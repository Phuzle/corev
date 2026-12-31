# Skills

A skill is a checklist corev's review agents follow for one area, such as security, React or your team's API rules. This page covers where skills come from, how to add your own sources, what corev checks before a skill is installed, and how updates and approval work.

A skill is a folder with a `SKILL.md` and optional reference files, the same format Claude Code uses. Agents see a short index of the skills that fit the change and read the full text when they need it. corev never runs anything in a skill: scripts are kept as text.

Everything here is on the **Skills** page: **Library** has the skills you have, **Marketplace** has the ones you can install and the sources they come from.

## Where skills come from

| From | How it gets in | Named |
| --- | --- | --- |
| [corev-skills](https://github.com/phuzle/corev-skills), Phuzle's marketplace | comes with corev, turned on | `security` |
| Your own | **New skill**, or **Import** | `money-rules` |
| A source: a git repo or a private server | **Marketplace → Sources**, then install from **Browse** | `source/skill` |
| The repo under review | corev reads it for each review | its own name |

A skill attaches to a review when the change has a language or path it lists, or always if it lists none. Turn any of them off in the library.

### Marketplace skills

The corev-skills release that comes with corev is fixed: corev checks its checksum when it is built, and new skills arrive with a new corev version. To change one, open its menu and pick **Customize**: that saves your own copy, and **Reset to built-in** goes back.

### Repo skills

corev reads `.corev/skills/` and `.claude/skills/` from the repo under review. They need no install. It reads the **base branch** only, so a pull request can't change the rules it is reviewed by, and a repo skill can't replace a built-in or library skill of the same name.

## Add a source

Open **Marketplace → Sources → Add source**. You need the `skills.manage` permission in Enterprise. **Test** reads the source and lists what it found; nothing is saved until you add it. A source's skills then show in **Browse**, and none is installed until you pick it.

### Git repo

Give an `https` or `ssh` URL, a branch, tag or commit, and a folder if the skills aren't at the top. corev finds skills in:

- `skills/*/SKILL.md`, `.claude/skills/*/SKILL.md` and `.corev/skills/*/SKILL.md`
- a `SKILL.md` at the top of the repo
- the plugins in `.claude-plugin/marketplace.json` that live in the same repo
- `skills/<publisher>/<name>/` with an `index.json`, the layout corev-skills has

For a private repo, sign in with one of your connected git accounts (Enterprise: needs `connectors.manage`), a token, or a deploy key. corev makes the deploy key and shows you the public half to add to the repo. Over ssh you confirm the host's fingerprint once.

corev downloads one commit. It runs no hooks and fetches no submodules or LFS files.

### Private server

Give the `https` URL of an `index.json` with one zip per skill, laid out like a corev-skills release. Sign in with a bearer token, a user name and password, or a header. If your own CA signed the server's certificate, add the CA; corev always checks certificates.

### What is left out

- Files that aren't text, files over 256 KB, and links. The source's card says **left out** and names them.
- A skill whose files don't match its checksum in the source's `index.json`. It isn't offered, and the card says so.

### Sign-in

corev encrypts a source's sign-in, sends it only to that source's host, and never shows it again. If the host redirects somewhere else, corev drops the sign-in.

### Edit a source

Open the source's menu and pick **Edit**.

- **A new URL starts clean.** The saved sign-in, deploy key, host fingerprint and CA stay with the old address, so you enter them again.
- **Installed skills don't change.** They keep their text and version. What differs at the new place shows as an update to review.
- **The name can't change while skills from it are installed**, because it is part of their names. Uninstall them first.
- **It may need approval again.** See [approval](#approval-enterprise).

## Import a zip, a folder or a repo

**Import** on the Skills page takes:

- a zip or a folder with one or more skills, up to 16 MB and 2,000 files
- a git repo, once or as a source to keep following
- a single file or pasted text: a `SKILL.md`, or a guide such as `CLAUDE.md` or `AGENTS.md`, which corev turns into a skill

Imported skills keep their plain name, so an import can't use a built-in's name. An import made once gets no updates.

## The install review

Before a skill from a source, zip, folder or repo is saved, corev checks the copy it would save and shows you the result with every file's text.

1. **Fixed checks**, always. They look for hidden characters, text that tells the reviewer what to do ("ignore previous instructions", "approve this change"), text about sending secrets somewhere, and scripts.
2. **The model check**, when a default model is set up. The model reads the skill as data and reports text that would steer the agents, leak something, or doesn't fit what the skill says it does.

corev saves the exact text you reviewed, turned off. If there is a critical finding, turning the skill on asks you to confirm.

### What it doesn't check

- Whether the skill's advice is any good.
- Files on a never-send path, and text past 120,000 characters: the model doesn't read those. The review lists them.
- Anything a model misses. A clean review isn't a guarantee, so read the text.

With no model set up, only the fixed checks run, and the review says so.

### Hidden characters

Some characters show as nothing on screen but a model still reads them: zero-width spaces, characters that reverse the reading order, and "tag" characters that can spell a whole sentence. corev flags every file that has one, and spells them out where it shows the file. Ordinary emoji are not flagged.

## Updates

corev checks each source once a day, or when you pick **Check now**. Nothing changes by itself: an installed skill stays on the version you installed, from corev's own copy, so reviews work when the source is down.

When a skill changed, the library shows **Review update** with the differences and a new install review. Apply it or dismiss it. corev also points out a tag that was moved to another commit, and a skill that now comes from another publisher.

## Approval (Enterprise)

Two policies decide who has the last word. Set them on **Marketplace → Sources** or under **Policies**; an instance admin can lock them.

| Policy | Values |
| --- | --- |
| Skill sources (`skills.sources`) | **Approved sources** (default): a source someone else adds waits for an admin, and so does an import. **Any source**. **Marketplace only**: no other sources or imports. |
| Admins turn on third-party skills (`skills.require_approval`) | On by default: each new skill, and each update, stays off until an admin approves that version. |

An admin here is anyone with `policy.manage`. While a source waits, corev doesn't contact it and its skills stay hidden. Changing an approved source's URL, branch, folder, CA or host fingerprint sends it back to waiting, unless an admin makes the change.

To hear about what is waiting, add an alert for **Skill or source needs approval** on the [Alerts](integrations.md#alerts) page. It is sent once per version, says who and what, and links to the page to approve it on.

An instance admin can also add sources for the whole instance. Organizations install from them but never see their sign-in.

In Personal there is nobody to ask, so nothing waits. You can still limit skills to the marketplace.

## Remove

- **Uninstall** in a skill's menu deletes corev's copy of it.
- **Remove** in a source's menu deletes the source and its sign-in. Skills installed from it stay, on the version they have, and get no more updates.
