// `corev review <refs…> --server <url> --token <token>`: run a review on a corev server from
// CI or a terminal, wait for it, print the findings, and exit non-zero on critical findings
// when asked (the GitHub Action and GitLab template call this). Filled in by M7's CI part.
export async function runReviewCli(_args: string[]): Promise<number> {
  console.error("corev review: not built yet");
  return 1;
}
