// src/utils/buildTaskUrl.ts
var buildTaskUrl = (projectId, sprintId, taskId) => {
  if (!projectId || !sprintId || !taskId) {
    throw new Error("projectId\u3001sprintId\u3001taskId \u90FD\u4E0D\u80FD\u4E3A\u7A7A");
  }
  return `https://www.teambition.com/project/${projectId}/sprint/section/${sprintId}/task/${taskId}`;
};
export {
  buildTaskUrl
};
