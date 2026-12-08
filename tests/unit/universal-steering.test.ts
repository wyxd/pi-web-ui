import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UniversalSession, UniversalSessionStore } from "../../server/universal/index.js";
import {
	BaseAgentDriver,
	type AgentCapabilities,
	type AgentEventSink,
	type SteerOutcome,
} from "../../server/universal/driver-base.js";
import type { PromptAttachment, ServerMessage, UiMessage } from "../../server/protocol.js";
import { foldSnapshotFrames } from "../helpers/snapshot-frames.js";

/** A driver whose first turn stays open until the test settles it. */
class ControllableSteerDriver extends BaseAgentDriver {
	readonly id = "controllable-steer";
	readonly name = "Controllable Steer";
	readonly capabilities: AgentCapabilities = {
		supportsModelSwitch: true,
		supportsThinkingLevels: true,
		supportsSteering: true,
	};

	sink?: AgentEventSink;
	steerCalls: string[] = [];
	steerOutcome: SteerOutcome = "injected";
	sendCount = 0;
	abortCount = 0;
	private finish?: () => void;

	async createSession(): Promise<string> {
		return "cs-1";
	}

	async resumeSession(_sessionId: string): Promise<void> {}

	async sendPrompt(_prompt: string, _attachments: PromptAttachment[] | undefined, sink: AgentEventSink): Promise<void> {
		this.sendCount += 1;
		this.sink = sink;
		if (this.sendCount === 1) sink.onTextDelta("before");
		await new Promise<void>((resolve) => {
			this.finish = resolve;
		});
	}

	override async steer(prompt: string): Promise<SteerOutcome> {
		this.steerCalls.push(prompt);
		return this.steerOutcome;
	}

	complete(text?: string): void {
		if (text) this.sink?.onTextDelta(text);
		this.sink?.onTurnComplete();
		this.finish?.();
	}

	async abort(): Promise<void> {
		this.abortCount += 1;
		this.finish?.();
	}

	dispose(): void {}
}

function textsOf(message: UiMessage): string {
	return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

function transcript(state: { messages: readonly UiMessage[] }): string[] {
	return state.messages.map((message) => `${message.role}:${textsOf(message)}`);
}

describe("UniversalSession steering", () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = mkdtempSync(join(tmpdir(), "pi-steer-test-"));
	});

	afterEach(() => {
		try {
			rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
		} catch {}
	});

	function makeSession(driver: ControllableSteerDriver) {
		const sent: ServerMessage[] = [];
		const store = new UniversalSessionStore(tempDir);
		const session = new UniversalSession({
			clientId: "steer-client",
			cwd: tempDir,
			send: (message) => sent.push(message),
			store,
			driver,
		});
		return { session, sent };
	}

	it("injects the message and splits the assistant stretch around it", async () => {
		const driver = new ControllableSteerDriver(tempDir);
		const { session, sent } = makeSession(driver);

		const first = session.prompt("first");
		await vi.waitFor(() => expect(driver.sink).toBeDefined());
		await session.prompt("steer me");

		expect(driver.steerCalls).toEqual(["steer me"]);
		const midway = foldSnapshotFrames(sent);
		expect(midway).not.toBeNull();
		expect(transcript(midway!)).toEqual(["user:first", "assistant:before", "user:steer me"]);
		expect(midway!.streamingMessage).not.toBeNull();

		driver.complete("after");
		await first;

		expect(transcript(foldSnapshotFrames(sent)!)).toEqual([
			"user:first",
			"assistant:before",
			"user:steer me",
			"assistant:after",
		]);
	});

	it("falls back to abort+resend when the engine cannot take the steer", async () => {
		const driver = new ControllableSteerDriver(tempDir);
		driver.steerOutcome = "idle";
		const { session, sent } = makeSession(driver);

		const first = session.prompt("first");
		await vi.waitFor(() => expect(driver.sink).toBeDefined());
		const second = session.prompt("fallback text");
		await vi.waitFor(() => expect(driver.sendCount).toBe(2));

		expect(driver.steerCalls).toEqual(["fallback text"]);
		expect(driver.abortCount).toBe(1);
		driver.complete("done");
		await Promise.all([first, second]);

		expect(transcript(foldSnapshotFrames(sent)!)).toEqual([
			"user:first",
			"assistant:before",
			"user:fallback text",
			"assistant:done",
		]);
	});

	it("collapses the steer capability after an unsupported engine answer", async () => {
		const driver = new ControllableSteerDriver(tempDir);
		driver.steerOutcome = "unsupported";
		const { session, sent } = makeSession(driver);

		const first = session.prompt("first");
		await vi.waitFor(() => expect(driver.sink).toBeDefined());
		const second = session.prompt("fallback text");
		await vi.waitFor(() => expect(driver.sendCount).toBe(2));

		expect(foldSnapshotFrames(sent)!.engineCapabilities?.steer).toBe(false);
		driver.complete("done");
		await Promise.all([first, second]);
	});
});
