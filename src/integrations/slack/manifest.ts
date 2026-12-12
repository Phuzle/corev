// The Slack app corev needs, as an app manifest, and a link that opens Slack's "Create an
// app" page with it filled in (like the GitHub App flow). Socket Mode, so no request URLs.
//   app_mentions:read  @corev in channels          chat:write   replies and live edits
//   im:history, im:read, im:write  DMs to the bot  commands     the optional /corev command
//   users:read, users:read.email   names, and the verified email for member matching

export const SLACK_BOT_SCOPES = ["app_mentions:read", "chat:write", "commands", "im:history", "im:read", "im:write", "users:read", "users:read.email"] as const;
/** Scopes corev can't work without (the others only add DMs, the slash command, names and email matching). */
export const SLACK_REQUIRED_SCOPES = ["app_mentions:read", "chat:write"] as const;

export function slackManifest(opts: { name?: string; slashCommand?: boolean } = {}) {
  const name = (opts.name ?? "corev").replace(/[^\w .-]/g, "").trim().slice(0, 35) || "corev";
  return {
    display_information: {
      name,
      description: "AI code reviews from Slack: @corev review <PR link>",
      long_description:
        "Mention @corev with a pull request link to review it. corev replies in the thread, updates the message as its agents work, and ends with the findings, a summary and a Post to PR button. Runs in your own corev; Socket Mode, so it needs no public URL.",
      background_color: "#4a1d3f",
    },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: name.toLowerCase().replace(/\s+/g, "-"), always_online: true },
      ...(opts.slashCommand === false ? {} : { slash_commands: [{ command: "/corev", description: "Review a pull request with corev", usage_hint: "review <PR link> [quick|standard|deep] [post] · status · link · help", should_escape: false }] }),
    },
    oauth_config: { scopes: { bot: [...SLACK_BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: ["app_mention", "message.im"] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Opens Slack's new-app page with the manifest prefilled. */
export const slackManifestUrl = (manifest: unknown) => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
