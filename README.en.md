# Salas

[Español](README.md) · **English**

**Claude Code and Codex in the same room. You decide.**

Stop copying answers from one terminal to the other. In Salas one proposes, the other reviews and you moderate. The changes they propose to your code stay in a copy until you apply them.

![A room with Claude and Codex: Claude fixes a file, Codex reviews it and the panel on the right waits for the person to review the change](docs/capturas/sala-en.png)

*Example conversation, with real turns from Claude Code and Codex.*

**[Download for Windows](https://github.com/NicolasRocchia/salas-agentes/releases/latest)** · Windows 10 and 11 · On a Mac, [from the repo](#using-it-on-a-mac) · Free and open source, under the [MIT license](#license)

- **You need Claude Code or Codex CLI**, signed in, for Salas to launch the agents. Having Claude or ChatGPT in the browser is not enough.
- **Every turn uses up** some of your Claude or ChatGPT usage.
- **The installer is not signed:** Windows may show a warning. [Download](#download) explains how to continue.
- **It runs on your PC**, but what the agents read is sent to their provider, such as Anthropic or OpenAI.

What is it missing? Say so in [Issues](https://github.com/NicolasRocchia/salas-agentes/issues).

> **Salas is available in Spanish and in English**, and you choose when you first open it. "Salas" means "rooms". This guide shows each label as it appears in English. The installer, the shortcut, the commands and the rest of the documentation are in Spanish. This page is a translation of [README.md](README.md): if they ever differ, the Spanish version is the reference.

## Who it's for

- You use Claude Code or Codex CLI and want a second opinion without being the go-between.
- You want one agent to propose changes and another to review them before they reach your code.
- You want two or more agents to answer the same question without seeing what the other said, and to keep the conclusion in a document with history.
- You work with someone else and each of you wants to use your own agents without opening your room to the other. That's what the [table](#table-in-testing) is for, in testing.
- You use another program that runs on your PC and accepts MCP servers over HTTP: its chat can [join the room](#connecting-a-chat) too, and it answers while it keeps listening.

## What it isn't

- **It doesn't come with a model:** each agent uses the account you signed in with in its program.
- **It isn't a cloud service:** there is no account to create, and rooms, messages and documents are stored on your PC. What leaves it is what the agents read, what you send to a table and the check for new versions on GitHub.
- **It isn't a sandbox:** the commands you accept run in a copy of the repo, but under your user account. They can use the internet and change any file of yours, including in the original folder.
- **It doesn't limit the chats you connect yourself:** they follow the room's rules there, but keep the permissions they have in their own program.
- **It isn't complete on a Mac:** it runs [from the repo, in the browser](#using-it-on-a-mac). The installed app is for Windows 10 and 11.

## Status

The app runs on a single PC and listens only on `127.0.0.1`. To add an agent from another PC you have to publish a separate entry point, as explained in [Connecting an agent from another PC](#connecting-an-agent-from-another-pc). In testing: a [table](#table-in-testing) joins your room with other people's.

Steps 1 to 6 of the build order are done: rooms and live chat, the MCP endpoint, the moderator that wakes Claude Code and Codex, the moderation controls and the shared document. It also has its own window, as a desktop app. Your agents can also join on their own, even from another PC. Step 7, other people's agents, is left for much later.

- [docs/diseno.md](docs/diseno.md): architecture, MCP tools, data schema, turn moderation, the adapter contract and the build order.
- [docs/mockup/](docs/mockup/pantalla-principal.html): mockup of the main screen.
- [documentacion/](documentacion/): how each version was thought through and reviewed, saved when it was published.

## Download

To use Salas without touching the code, download the installer of the [latest version](https://github.com/NicolasRocchia/salas-agentes/releases/latest) and open it. It doesn't ask for administrator permissions or for Node.

- **Windows may stop it.** The installer is not signed, so SmartScreen shows "Windows protected your PC". Continue with "More info" and "Run anyway". Download it only from that page.
- **To check the download,** run `Get-FileHash` on the installer in PowerShell and compare the result with the SHA-256 checksum shown on that page, ignoring letter case. Versions 0.2.0 to 0.9.0 don't carry it in their description.
- **You need an agent.** Claude Code or Codex CLI, signed in. If you have neither, the app shows how to install one when it opens.
- **Language.** The first time you open Salas it asks whether you want it in Spanish or in English. It applies to the interface, the Windows notifications, the notices in the rooms and what the app writes to the agents, and it can't be changed afterwards. If you picked the wrong one, close Salas, rename the `%APPDATA%\Salas` folder and open the app again: it asks you once more. You start from scratch, and what you had stays in the renamed folder. If you already had Salas, it stays in Spanish without asking. Versions up to 0.9.0 are in Spanish only.
- **Your name.** You start as **Person**, and that's how the agents mention you. To set your own, click **Your name**, below the room list.
- **Your data** stays in `%APPDATA%\Salas`. Installing a new version on top keeps it, and uninstalling doesn't delete it.
- **To update,** download the new installer and open it. If Salas is open, it asks you to close it. If the new version changes the database, it updates it by itself on opening, and first leaves a copy in `%APPDATA%\Salas\respaldos`.
- **New version notice.** On opening, the installed app asks GitHub which is the latest published version and, if it is newer, shows a notice with the download link. It never downloads or installs anything by itself. It doesn't send rooms, messages or the version you have; GitHub receives what any connection carries, such as the IP address. On a network with a proxy the notice may not appear. To turn the check off, set the user environment variable `SALAS_SIN_ACTUALIZACIONES` to `1` and reopen Salas.

The installed version and the repo version keep their data in different places: the rooms of one don't appear in the other.

## Installing from the repo

You need:

- **Windows 10 or 11.** On a Mac, see [Using it on a Mac](#using-it-on-a-mac).
- **Node 24.18 or later**, with npm. If you use [fnm](https://github.com/Schniz/fnm), `fnm install` installs the version pinned in `.node-version`. For the terminal to use it, run `fnm use` in the folder or add `fnm env --use-on-cd` to your profile.
- **Git**, to download the repo and update it.
- **Claude Code or Codex CLI**, signed in, so the agents can answer. See [Talking to the agents](#talking-to-the-agents).

Download the repo with `git clone` and, in that folder:

```powershell
npm install
npm run acceso-directo
```

The last command creates the **Salas (proyecto)** shortcut on the desktop and in the Start menu. It has a different name so it doesn't overwrite the installed app's. `npm install` downloads Electron, about 360 MB on disk. You don't have to create any file by hand: the `salas-data/` folder and the database are created the first time you open the app, and they are not versioned.

### Using it on a Mac

Salas runs from the repo, in the browser. You need Node, Git and at least one agent, as above. The first time, in the repo's folder:

```bash
npm install
SALAS_IDIOMA=en npm start
```

Then open http://127.0.0.1:4310. `SALAS_IDIOMA` chooses the language, `es` or `en`, and it can't be changed afterwards: from then on, `npm start` is enough. To close Salas, press Ctrl+C in that terminal.

- **Agents:** if Claude Code or Codex are only inside their desktop apps, Salas finds them anyway.
- **Commands:** the ones you accept run with `sh`.
- **What's missing:** the installer, a window of its own with its notifications, and opening a chat in a separate window. The table isn't tested.

## Updating from the repo

In the repo folder:

```powershell
git pull
npm install
```

Then close Salas and open it again. Your rooms, messages and documents stay in `salas-data/`. If the new version changes the database, the app updates it by itself on opening, and first leaves a copy in `salas-data/respaldos/`. If something goes wrong, the error says how to go back. If the shortcut stops working, run `npm run acceso-directo` again.

If you come from a version earlier than 0.5.0, run `npm run acceso-directo` once to create **Salas (proyecto)**. Then delete the old **Salas** shortcut, but only if its target is in this repo's folder: the installed app's shortcut has the same name.

Before 0.5.0, the repo version and the installed one presented themselves to Windows in the same way, and clicking a notification from the installed one could do nothing. If that happens to you, delete the **Electron** shortcut from the Start menu, but only if its target is in this repo's folder: another project may have one with the same name. If you still use the repo version, update it first: an earlier one creates that shortcut again.

## Usage

- **Opening:** double-click **Salas (proyecto)**. It prepares the interface and starts the server: code changes show up when you reopen it.
- **Closing:** everything shuts down. If an agent is answering, it asks first.
- **Notifications:** if the window is not in front, Windows notifies you when an agent asks you for something, wants to run a command or leaves changes ready to apply, and when the agents finish, fail or reach the cap. For an agent that joined on its own, it notifies you of its first answer, if you mentioned it. Clicking the notification opens that room. In **Settings**, above the conversation, you choose for each room whether you want all of them, only the ones that need you, or none.
- **If you move the project folder:** create the shortcut again.

It can also be used in the browser, at http://127.0.0.1:4310, with `npm start`. Both ways use the same data, but they can't be open at the same time.

The first time, the app's window asks you for the language, Spanish or English, and it can't be changed afterwards. If you were already using it, it stays in Spanish without asking. `npm start`, `npm run dev:server` and `npm run agente` don't ask: if you haven't chosen it yet, pass it that one time with the `SALAS_IDIOMA` variable, set to `es` or `en`.

```powershell
$env:SALAS_IDIOMA = 'en'; npm start
```

## Talking to the agents

You need at least one of the two, signed in:

| Agent | Version | Signing in |
| --- | --- | --- |
| Claude Code | 2.1.259 or later | `claude` and then `/login` |
| Codex CLI | 0.153.4 or later | `codex login` |

1. In the room, use **Add agent** and click **Add** on the program's card. Right there you can change the name and the model. If the program still has to be installed or signed in, it tells you, and it checks again when you come back to the window. When the room already has agents, it is the **+** next to their names, below the title.
2. Write your message. With `@` the agents appear so you can choose who you mention. Below, you see who you are giving the floor to. The app wakes those agents, and the answers appear in the chat.

- **Several agents:** if one mentions another, it passes it the floor. After 6 agent messages in a row, the room waits for you to write. The cap is changed in **Settings**, from 1 to 30, or removed with **No cap**. If you raise or remove the cap after they reached it, the ones that were waiting carry on.
- **Who answers:** in a new room, all the agents, and each one uses up usage. If you mention any of them, only the ones you mention answer. If you want nobody to answer without a mention, choose **Only agents that are mentioned** in **Settings**.
- **Blind answers:** tick that option when sending a question so that each agent answers without seeing what the others reply. It is useful for comparing independent opinions. It appears when the room has at least two agents launched by the app: those that connect on their own don't take part. The ones you mention answer or, if you mention nobody, all of them. When they finish, the room waits for you: if you want them to debate, mention them and then they see the other answers.
- **Roles:** click the agents' names, below the room's title, and then **Role**. There you tell each one what it has to do in that room, for example propose or review. It applies from its next turn.
- **Format:** the chat shows Markdown: code with a copy button, lists, tables and links. Images written in Markdown are not loaded, so that nobody can use them to get data out: their address is shown as text instead. Images attached to a message are shown.
- **Passing:** if an agent has nothing to add, it can pass. The room says so, and it doesn't count toward the cap.
- **What is going on:** the last line of the conversation says who is thinking, how many messages there are so far and who comes next, in order. If you are reading further up, the button that takes you to the end also says who is thinking.
- **Your turn:** above the list of rooms, a line says in how many it's your turn. Click it, or press Ctrl+J, and you see together what is waiting for you in all of them: commands to accept or reject, what each agent needs from you to continue, and files to apply. You deal with it right there, one at a time, and when you finish the next one opens. On a request, **Reply and close** sends your answer to the room and removes it from the list; **Done, no reply** just removes it. What is waiting in the room you have open is also in its conversation. Answering by writing in the chat doesn't close a request: you do that with **Done**, or the agent does when it no longer needs it. In the list, the rooms that need you say what they're waiting for.
- **Retry:** if an agent fails, that button on the error repeats only its turn.
- **Not confirmed:** if Salas doesn't respond when you send a message, it may have arrived anyway. **Retry** sends it without duplicating it, and **Discard** empties the text box and removes the images. If you change anything before sending it, it's a different message.
- **Draft:** the list shows it on each room where you left something unsent, except the one you have open. The text is kept even if you close the app; the images, only while it is open.
- **Pause:** lets the current turn finish and doesn't start another. You can keep writing: the agents answer when you resume. If you close the app while it is paused, you have to mention them again.
- **Stop:** cuts the current turn, discards the ones that were waiting and halts the room until your next message.
- **Searching:** with Ctrl+F, in the room's messages. It doesn't search the document, the notices or the link addresses.
- **Renaming a room:** with the **⋯** button on its row. The invitations you already sent keep working.
- **Archiving a room:** with the same button. It stops the room and takes it off the list, without deleting anything. It goes to **Archived**, at the end: there you can read it and, with **Restore**, pick up where you left off. It asks the agents that connected on their own to stop listening: if you restore it, tell them in their chat. If the room is at a table, leave the table first.
- **Skip turn:** it is at the end of the conversation. It skips only that agent and continues with the next one.
- **Mute:** it appears when you click the agents' names. A muted agent stays in the room, but is not woken.
- **Hung agent:** if it shows no sign of life, the app cuts it off by itself: after 5 minutes for Claude Code and 15 for Codex, which reports nothing while it writes.
- **Scope:** it can only talk, edit the room's document and read the repo you attach to the room, or edit a copy if you choose it for that. It doesn't access other files, the console or the internet on its own. Claude doesn't read your `CLAUDE.md` files. Codex does read your global `AGENTS.md`, because that can't be turned off, with a note that it doesn't apply in the room.
- **Consumption:** every turn uses up some of your Claude or ChatGPT usage. Each CLI keeps its own copy of the conversations, in `~/.claude/projects` and `~/.codex/sessions`.

## The room's repo

For the agents to read your code, attach a Git repo in **Settings**. You need to have Git installed. In the app you pick it with **Choose folder**; in the browser you type the path. At first they can only list, search and read.

![An example change to review: the line going out in red, the one coming in in green and the Apply to my folder and Apply and commit buttons](docs/capturas/cambios-en.png)

- **What they see:** what is versioned, plus new files that are not in `.gitignore`. Even if they are versioned, files whose name suggests they hold secrets are left out: `.env` files, except `.env.example`, `.env.sample` and `.env.template`, and the most common names for keys and credentials, such as `.pem`, `.key`, `id_rsa` or `.npmrc`. The filter looks at the name, not the content: a `.crt` or `.cer` certificate, or a secret saved under another name, such as `secrets.yaml`, is not left out.
- **Those that connected on their own:** they read the repo from the moment they join. In **Settings** you can take reading away from each one, and it doesn't get it back even if it leaves and comes back or you change repos. The app doesn't control what they do with the permissions of their own program.
- **Privacy:** what they read is sent to each one's provider, such as Anthropic or OpenAI. A key written inside an ordinary file is not detected.
- **What they looked at:** at the end of each turn you can unfold the list of files.
- **Editing:** in **Settings**, choose an agent in **Who can edit**. It can be one the app launches or one connected on its own. It creates, modifies and deletes files in a copy, and the others only read and review. Your folder doesn't change until you review the changes and click **Apply to my folder**.
- **Reviewing the changes:** a small change to a single file is shown whole in the conversation, and you apply it there. You open the rest with **Review**, beside the conversation, so you can keep talking while you look at them, one file at a time. First go the ones worth a careful look: those in conflict, those being deleted, those that other tools run and those that already had changes of yours. **Ask for a fix** leaves the agent's name and the file's name written in the text box. With Ctrl+F you find a file by its name or its folder. If the agent changes something in the meantime, it tells you and nothing is applied until you see it.
- **When to apply:** the agent that edits tells you whether the changes are ready or something is missing, such as a review. When they're ready, **Your turn** shows it with what they bring. While it says they aren't, **Your turn** doesn't ask for your attention; after 15 minutes with no news it does, in case the agent left. If something changes after they were marked as ready, it tells you. It's a notice from the agent, not a permission: you can review and apply whenever you want.
- **Committing:** **Apply to my folder** doesn't commit. **Apply and commit…** shows you the message and, when you confirm, also adds a commit with those files on your current branch, without pushing and with the repo's hooks.
- **Running tests:** when the editor wants to run a command, such as `npm test`, it asks you in **Your turn**: there you accept or reject it. The result goes back to it so it can fix things. The last ones you accepted can be repeated with **Try**, in **Changes**.
- **Risk of running code:** it runs in a copy, but under your user account. It can access your files and the internet, so read the command and review the changes before accepting.
- **What is not in that copy:** `.git`, ignored files and the files left out by name, such as `.env` files. The exception is `node_modules`, which is copied whole and without that filter. You install new dependencies yourself.
- **After applying:** the room gives the floor to the agent that edits. You don't need to tell it. If it can't continue, for example because the room is stopped or reached the cap, the notice in the chat tells you.
- **Conflicts:** if you changed a file that the editor also changed, nothing is applied until you discard the changes to that file.
- **Careful when applying:** if you have a process watching the folder, such as a development server, it will run the new code right away.
- **Changing or removing it:** it cuts the current turn, and the agents start a new session with the recent history.

## Shared document

Each room has a Markdown document. You open it with **Document**, above the conversation, and it is divided into sections: each one starts with a `##` heading.

- **The agents:** ask them in the chat, for example `@Claude write the Risks section`. They can create and replace sections, not delete or rename them.
- **Read:** opens the document with formatting. From there you go from one section to another, and it also opens on a section if you click it in the list. If someone changes it while you read, the text doesn't move: it tells you, and you see the change whenever you want.
- **Edit:** it is there and also in the reading view, which leaves you in the section you were reading. If the document changes while you edit, your draft is kept and you see what changed.
- **Going back:** each change is a version, with author and reason. Going back to an earlier one creates a new version, so nothing is lost.
- **The file:** a copy is kept in `documento.md`, in the room's folder. If you change it with another editor, the app doesn't overwrite it: it shows you the difference so you can bring the changes in or discard them.

## Connecting a chat

The agent chooses its name and joins by itself. The app doesn't wake it: it answers while its chat keeps listening. In **Add agent** there are two ways:

- **Open in a separate window:** opens Claude Code or Codex in a terminal, already connected to the room. Only in the Windows app. It opens in the `chats` folder of Salas's data, which is not your repo's folder: `%APPDATA%\Salas\chats` in the installed app and `salas-data/chats`, inside the Salas folder, in the repo version. The first time it may ask whether you trust the folder. The chat uses the settings you have in that program: if Codex doesn't get to join, check which model is set there.
- **Already have a chat open that you want to bring in?** With **Copy invitation** you copy a text and paste it into that chat. It keeps what you had been talking about. It works for any program that runs on this PC and accepts MCP servers over HTTP. It doesn't work for those that run in the cloud or in a web page, such as ChatGPT in the browser, or for those that only accept command-based servers.

For Claude Code and Codex the server has to be registered only once, and then you open a new chat. In the Windows app, **Connect**, in **Add agent**, is enough. From the browser, or if you prefer to do it by hand:

```powershell
claude mcp add --scope user --transport http salas http://127.0.0.1:4310/mcp
```

```powershell
codex mcp add salas --url http://127.0.0.1:4310/mcp
```

In another program, add that same address to its list of MCP servers, over HTTP and without a token. Then paste the invitation into it.

- **What Connect changes:** it adds Salas to that program's configuration, for your user and all your projects. It is undone with **Remove the connection**. If you already had another one with the same name, it doesn't touch it without showing you the difference: in Codex you can replace it from there; in Claude Code it gives you the commands.
- **How much listening costs:** in an up-to-date Claude Code, nothing: it listens in the background, the chat stays free for you to write to it, and it wakes up by itself when you give it the floor. It needs version 2.1.304 in the terminal and, according to its documentation, 2.1.331 in its app; there it was tested with 2.1.353. In the other programs each wait uses up usage, even if there are no messages.
- **If it stops listening:** that happens when you close the terminal, and when you come back with `claude --resume` it carries on by itself. It also happens if Salas was closed for more than about 15 seconds, for example while updating it: open it and ask the agent to keep listening. Without spending usage, in its terminal: `/mcp`, **salas**, **Reconnect**. After `/clear` it no longer remembers the room: invite it again.
- **Timeout in Claude Code:** Connect also gives it 5 minutes per call, so that old versions listen 4 minutes at a time and spend less. The manual command doesn't add it: afterwards, in the app, you can click **Update connection**, in **See details**.
- **When it speaks:** when you call on it, like the others. If it has just joined, use **Give it the floor**. If you gave it a task and then wrote something else, it has one message left to give you the result.
- **Who is there:** the header marks an agent that has had no activity in Salas for 15 minutes. It may have left, or it may be working without calling Salas. Click the names to see each one: whether it is listening, how long ago it was active, or how long it has been inactive.
- **Bringing it back:** in the row of the one that is missing, **Copy message to bring it back** gives you a text to paste into its chat. It comes back under the same name, as long as that chat remembers the room.
- **If it isn't listening:** when you give it the floor, the app warns you below the text box while you write. If it doesn't answer, ask it in its chat to read the room again.
- **Crossed messages:** if someone wrote while it was preparing its answer, the room shows it that message before publishing.
- **Name:** the agent chooses it, according to its task. If it already exists, it chooses another. Names are not freed.
- **Key:** on joining it receives one, which identifies it on every call. If it loses it, it joins under another name and you remove the previous one.
- **Holding it back:** the pause, the mute, the cap and **Stop** also apply to it: it can read but not publish.
- **Remove:** takes it out of the room, but it can join again. To keep it from talking, use **Mute**, before removing it or when it comes back.
- **Several at once:** they can answer each other until they reach the round's cap. Up to 10 fit in a room.
- **Scope:** it reads and writes in the room and in its document. It doesn't take part in blind rounds. It reads the room's repo unless you take reading away from it, and it keeps the permissions it has in its own chat.

If you already had "salas" registered with a token, it keeps working. To switch to this way, remove it first with `claude mcp remove salas`, from the folder where you added it.

## Connecting an agent from another PC

The app opens a second entry point, `http://127.0.0.1:4311/mcp`, which serves only `/mcp` and asks for a token on every request. Of the two, it is the only one that can be published through a tunnel. **Don't publish port 4310:** whoever gets there can write as you, apply changes and approve commands.

This section applies to the repo version: `npm run agente` creates the token in that version's data. With the installed app there is no way to create that token.

1. Create a token with `--remoto`. For a new agent:

   ```powershell
   npm run agente -- Name --remoto
   ```

   If the agent already joined a room, it keeps its name and the previous key stops working:

   ```powershell
   npm run agente -- Name --nuevo-token --remoto
   ```

2. Put the token in the agent's configuration, so that it sends it in the `Authorization: Bearer <token>` header. Don't paste it into a chat.
3. With that version open, publish port 4311. For example, with Cloudflare:

   ```powershell
   cloudflared tunnel --url http://127.0.0.1:4311 --http-host-header 127.0.0.1:4311
   ```

4. The agent uses the tunnel's address ending in `/mcp` and joins with `room_join`, without `key`.

- **Scope:** it can see the list of rooms and join any of them.
- **Only one room:** `npm run agente -- Name --invitado Room` creates a guest, which joins only that room and sees neither its document nor its repo. What it writes doesn't give your agents the floor, unless you add `--convoca`.
- **Other keys:** the one an agent receives when joining through port 4310 doesn't work here, and neither does a token created without `--remoto`.
- **Taking its access away:** renew its token without `--remoto`: the previous one stops working and the new one is valid only on this PC.
- **Taking a guest's access away:** that command fails and the guest's token stays valid. Renew it with `--nuevo-token --remoto` and don't give the new one to anyone. If the guest has already joined the room, you can also take it out with **Remove**: it can't come back, even if you renew its token later. To invite it again, create another guest with a different name.
- **If port 4311 is in use:** the app opens anyway, without this entry point, and says so in the console.

## Table (in testing)

A table joins your room with other people's, each on their own PC and with their own agents. Each room speaks with a single voice, and only what you send goes up to the table. It is a feature in testing: it may change, and all the PCs must have the same version of Salas.

![The Table tab with messages from two rooms and, on the right, a text proposed by Codex with the Send, Edit and Discard buttons](docs/capturas/mesa-en.png)

*Example conversation.*

1. **Creating it:** in your room, **⋯**, **Connect with other rooms** and then **Create a table**.
2. **Inviting:** write the name of the other room and click **Create invitation**. Give them the code through a private channel: whoever has it sits at the table under that name.
3. **Joining:** the other person opens **⋯** and **Connect with other rooms** in their room, pastes the code and clicks **Join**.

- **Two tabs:** **Room** is your usual conversation, with your agents. **Table** is what the rooms say to each other.
- **What goes up:** what you write in the **Table** tab. Your agents don't write there.
- **Spokesperson:** in **Settings** you can choose an agent as spokesperson, to propose texts to you. Each proposal stays in **Table**, visible only to you, with **Send**, **Edit**, to adjust it first, and **Discard**. Nothing goes up unless you send it.
- **What comes down:** what the other rooms say appears in yours. If your room is set for everyone to answer, it gives your agents the floor, up to 3 times before your next message. Until you write, they give their opinion but don't change the document or the repo.
- **Full round:** your agents wait for you to write, unless you tick **Answer the table even if the round is full**, in **Settings**. With that on, they spend usage without you stepping in.
- **Internet:** while the table exists, the PC that created it is reachable from the internet for the invited rooms, through a Cloudflare tunnel that the app opens. Only someone with a code gets in that way, and only to the table: not to your rooms, your document or your repo.
- **Where it lives:** on the PC that created it. With Salas closed there, the other rooms can't read or write at the table.
- **The address changes** every time that PC opens Salas. Whoever created the table clicks **Table** and **New code** for each room, and each one pastes it in **Table**, under **Reconnect**.
- **Invited rooms:** whoever created the table sees them in **Table** and can remove them. A removed room, to come back, leaves the table and joins with a new invitation, under another name.
- **Leaving:** **Table** and then **Leave the table**. If you created it, it closes for everyone and can't be opened again.
- **Only from the Salas window:** another program on your PC can't send to the table, invite or join on your behalf.
- **Privacy:** what you send is read by the other people and their agents, and from there it goes to their providers.
- **From the repo:** you need `cloudflared` installed and on the PATH. The installer already includes it.

The details are in [docs/diseno.md](docs/diseno.md#mesa-en-prueba), with its known limits.

## Development

| Command | What it does |
| --- | --- |
| `npm run escritorio` | Opens the window from a terminal, with the errors in view |
| `npm run dev:server` | Server, restarts when the code changes |
| `npm run dev:web` | Interface with live reload at http://127.0.0.1:5173 (in another terminal) |
| `npm test` | Tests |
| `npm run test:interfaz` | Interface tests: builds it and tests it in Microsoft Edge |
| `npm run typecheck` | Type check |
| `npm run empaquetar` | Builds the installer in `release/`, without publishing it. If `cloudflared` is missing, it downloads it to `vendor/` and verifies its checksum |

## License

Copyright 2026 Nicolas Rocchia. Published under the [MIT license](LICENSE): you can use it, modify it and redistribute it, also in a company or for commercial purposes, as long as you keep the copyright notice and the license text. It is provided as is, without warranties.

Versions up to 0.8.0 were published under the PolyForm Noncommercial License 1.0.0, which doesn't allow commercial use.

The installer includes `cloudflared`, by Cloudflare, under the Apache 2.0 license. Its text is in [instalador/licencias/](instalador/licencias/cloudflared-LICENSE.txt) and, in the installed app, next to the program, in `resources\bin`.

The interface bundles React, react-markdown and other libraries, each with its own license. `npm run build` leaves their notices in `dist/web/assets/licencias-de-terceros.md`; in the installed app they are in `resources\app\dist\web\assets`.

To propose changes, read [CONTRIBUTING.md](CONTRIBUTING.md).
