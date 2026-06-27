// src/utils/parseBranchName.ts
var parseBranchName = (branch) => {
  const m = branch.match(/^(dev|fix)-(.+)-([A-Z]{4}-\d+)$/);
  if (!m) return null;
  return { type: m[1], version: m[2], ticket: m[3] };
};
export {
  parseBranchName
};
