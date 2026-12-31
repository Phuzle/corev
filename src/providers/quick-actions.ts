/**
 * GitLab runs a line of a comment or description that starts with `/approve`, `/merge`,
 * `/assign`… as a command of the account that wrote it. What corev posts is partly written by
 * a model that read the merge request, so none of it may be one: a space first makes the line
 * plain text and looks the same. In code blocks too, so nothing depends on where a block ends.
 * GitLab drops carriage returns before it looks, so they go first here as well.
 */
export const noQuickActions = (text: string) => text.replace(/\r/g, "").replace(/^\/(?=\w+(?:\s|$))/gm, " /");
