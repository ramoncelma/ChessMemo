import { expect, it } from "vitest";
import { parseHash } from "../src/route";

it.each([
  ["", "dashboard", []],
  ["#nonsense/x", "dashboard", []],
  ["#read/abc/2/all", "read", ["abc", "2", "all"]],
  ["#explorer/id/e4/e8%3DQ%23/O-O", "explorer", ["id", "e4", "e8=Q#", "O-O"]],
  ["#read/%E0%A4%A", "read", []],
])("reads the address %s", (hash, tab, path) => {
  expect(parseHash(hash)).toEqual({ tab, path });
});
