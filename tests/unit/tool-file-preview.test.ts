import { describe, expect, it } from "vitest";
import { changedLineRange, readLineRangeFromArgs } from "../../web/src/tool-file-preview";
import type { DiffHunk } from "../../web/src/file-diff";

describe("tool file preview targets", () => {
	it("readLineRangeFromArgs uses offset/limit", () => {
		expect(readLineRangeFromArgs(JSON.stringify({ path: "a.md", offset: 10, limit: 5 }))).toEqual({
			lineStart: 10,
			lineEnd: 14,
		});
	});

	it("readLineRangeFromArgs supports startLine without limit", () => {
		expect(readLineRangeFromArgs(JSON.stringify({ path: "a.md", startLine: 3 }))).toEqual({ lineStart: 3 });
	});

	it("readLineRangeFromArgs does not force source view for line 1", () => {
		expect(readLineRangeFromArgs(JSON.stringify({ path: "a.md", offset: 1, limit: 20 }))).toEqual({});
	});

	it("readLineRangeFromArgs tolerates streaming (partial JSON)", () => {
		expect(readLineRangeFromArgs('{"path":"a.md","offset": 42, "limit": 10')).toEqual({
			lineStart: 42,
			lineEnd: 51,
		});
	});

	it("readLineRangeFromArgs returns empty without a target line", () => {
		expect(readLineRangeFromArgs(undefined)).toEqual({});
		expect(readLineRangeFromArgs(JSON.stringify({ path: "a.md" }))).toEqual({});
	});

	it("changedLineRange picks the first and last changed new lines", () => {
		const hunks: DiffHunk[] = [
			{
				header: "@@ -1,3 +1,4 @@",
				lines: [
					{ type: "context", oldLineNum: 1, newLineNum: 1, content: "a" },
					{ type: "del", oldLineNum: 2, content: "b" },
					{ type: "add", newLineNum: 2, content: "B" },
					{ type: "context", oldLineNum: 3, newLineNum: 3, content: "c" },
					{ type: "add", newLineNum: 4, content: "d" },
				],
			},
		];
		expect(changedLineRange(hunks)).toEqual({ lineStart: 2, lineEnd: 4 });
	});

	it("changedLineRange falls back to oldLineNum for deletion-only hunks", () => {
		const hunks: DiffHunk[] = [
			{
				header: "@@ -7,2 +7,1 @@",
				lines: [
					{ type: "context", oldLineNum: 7, newLineNum: 7, content: "a" },
					{ type: "del", oldLineNum: 8, content: "b" },
				],
			},
		];
		expect(changedLineRange(hunks)).toEqual({ lineStart: 8, lineEnd: 8 });
	});

	it("changedLineRange ignores hunks without changed lines", () => {
		expect(changedLineRange([])).toEqual({});
		expect(
			changedLineRange([
				{
					header: "@@ -1,1 +1,1 @@",
					lines: [{ type: "context", oldLineNum: 1, newLineNum: 1, content: "a" }],
				},
			]),
		).toEqual({});
	});
});
