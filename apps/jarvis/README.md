# Jarvis for Windows

One script that turns a Windows PC into a private voice assistant. You say "hey Jarvis", it answers in
a calm British voice, and it can use the mouse and keyboard for you. It runs on your PC, with no account
and no subscription.

Jarvis is a setup, not a new program. The listening, speaking and clicking come from
[localdive](https://github.com/EschatiaLabs/localdive) (Apache 2.0). This folder adds the choice of brain,
the voice and manner, checked downloads, and a start script.

**Status: early.** The setup logic is tested on Windows by `.github/workflows/jarvis.yml`. A full
installation, the microphone, the voice, and Glimmer on a real graphics card have not been tested yet.

## Look first

Download the script, then see what it would do. This changes nothing:

```powershell
irm https://raw.githubusercontent.com/JustAdev742/codespace/claude/magical-cori-gooipj/apps/jarvis/setup.ps1 -OutFile jarvis-setup.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File jarvis-setup.ps1 -PlanOnly
```

## Install

Use a normal PowerShell window, not one run as administrator. The script lists every download and waits
for you to type `yes`:

```powershell
powershell -ExecutionPolicy Bypass -File jarvis-setup.ps1
```

| Option | What it does |
|---|---|
| `-CallMe "boss"` | How Jarvis addresses you. Left out, it uses no form of address. |
| `-WakeWord "hey computer"` | Another wake phrase. With an empty one, Jarvis reacts to all speech it hears. |
| `-Brain small` | Skip the big brain, even if it would fit. |
| `-AllowAdmin` | Install even though the window has administrator rights. See below. |

### If your Windows runs everything as administrator

Some customised versions of Windows turn User Account Control off, so every program has full rights. Setup
then stops, because Jarvis would have them too: a mistake, or text on a web page that tricks it, could change
anything on the PC. The safer way is to turn User Account Control back on and restart. To accept the risk
instead, add `-AllowAdmin`.

## Which brain you get

| PC | Brain | Download |
|---|---|---|
| No NVIDIA card, or under 12 GB on it | Qwen3.5 2B | about 3.6 GB |
| 12 or 16 GB NVIDIA card and 16 GB RAM | Muse Glimmer 1.5, IQ2_XS | about 14.6 GB |
| 20 GB NVIDIA card or more, and 16 GB RAM | Muse Glimmer 1.5, IQ3_XXS | about 16.2 GB |

Downloads exclude Ollama, llama.cpp and localdive's own packages.

- Glimmer writes the answers. A small model still decides the clicks, because that has to be quick.
- On a 12 GB card Glimmer leaves little room, so the clicking models may run on the processor.
- localdive asks the brain to answer without long thinking. That keeps replies quick, but Glimmer's published
  test scores were measured with thinking on, so expect less than those.

## Safety and privacy

- Speech, screenshots and answers stay on the PC. Websites and apps that Jarvis opens still use the internet.
- Jarvis asks before it sends, deletes, buys, installs or types in a terminal. Press Escape twice to stop it.
- Text on the screen can try to trick an AI that reads it. Read each question before you allow it, and close
  banking and password windows first.
- To try it without giving it control, run `localdive do "where do I change the wallpaper" --show`. It points
  and explains, and cannot click or type.
- localdive is pinned to one commit. Glimmer is checked against the checksum Hugging Face lists, which catches
  a broken download but does not prove who made the file.
- Your earlier localdive settings are copied before they are replaced.

## The voice

The voice is George, one of the British voices that come with Kokoro (Apache 2.0). It is not a copy of the
film's Jarvis: that would mean cloning a real actor without his permission.

## Remove it

```powershell
uv tool uninstall localdive
```

```powershell
Remove-Item -Recurse "$env:LOCALAPPDATA\Jarvis"
```

Ollama and llama.cpp can be removed in Windows Settings, under Apps.

## Tests

```powershell
powershell -ExecutionPolicy Bypass -File tests/setup.tests.ps1
```

They need Python 3.11 or newer, install nothing and download no model.
