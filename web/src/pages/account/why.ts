/** Why connecting failed, in the page's own words: the address says only which one. */
export const WHY = {
  denied: "You said no on GitHub, so nothing was connected.",
  "not-yours": "Someone else started this connection. Connect from your own corev page.",
  app: "This workspace's GitHub App can't connect people right now. Ask an admin to look at Git hosts.",
  again: "The link expired, or GitHub didn't accept it. Connect again.",
  github: "GitHub didn't answer as expected. Try again in a moment.",
};

export type Why = keyof typeof WHY;
