# iPSS Agent

**[InterPSS Agentic Power System Simulation Agent](https://tinyurl.com/interpss)** for AC load flow, DC-based contingency analysis, and report generation, including NERC TPL-001-5 style. This repository ships agent-facing skills for **OpenAI Codex Desktop** and **DeepSeek Harness** (build and CLI details in [Setup.md](Setup.md); DSH plugin in [InstallDSHPlugin.md](InstallDSHPlugin.md); Codex Plugin in [codex_plugin_user_guide.md](docs/codex/user_guide/codex_plugin_user_guide.md)). 

The batch run canonical skill is `[.agents/skills/ipss-sim/SKILL.md](.agents/skills/ipss-sim/SKILL.md)`. (see [batch chat user guide](docs/user_guide/batch_chat_user_guide.md) for details):

![ipss-agent-chat](./docs/image/ipss-agent-chat.png)

It is also integrated into DeepSeek Harness as a DSH Plugin. You can run power system simulation in the traditional step-by-step way in a local sandbox ([DSH plugin user guide](docs/user_guide/dsh_plugin_user_guide.md)):

![ipss-dsh-plugin](./docs/image/ipss-dsh-plugin.png)

The simulation results can be visualized in a one-line diagram:

![ipss-dsh-diagram](./docs/image/ipss-dsh-diagram.png)

## Environment setup

**Prerequisites:** Java JDK 21, Maven (or the included `mvnw` wrapper).

Prompt Codex Desktop, Claude Code, or DeepSeek Harness to clone and build **ipss-agent**:

```text
Install(Update) and setup ipss-agent from https://github.com/InterPSS-Project/ipss-agent
```

Depending on your network speed, it may take some time to download dependencies and build the CLI.

Build the Java CLI from the project root:

```bash
./mvnw -q clean package
```

This produces `target/ipss-agent-cmd-1.0.0-uber.jar`. See [Setup.md](Setup.md) for the full layout, tests, and configuration.

Test the setup with a sample case directory:

```text
init  # for the first time installation
/ipss-sim data/ieee/Ieee118Bus/ "IEEE 118-Bus Test Case"
```

### DSH Plugin setup

Install DeepSeek Harness (Desktop version is recommended). Prompt DeepSeek Harness to install or update InterPSS DSH plugin:

```text
Install(Update) InterPSS DSH plugin
```

Open the iPSS Agent folder as a workspace in DSH. You can then run the power system simulation workflow or chat following the DSH plugin user guide.

### Codex Desktop plugin setup

Open the iPSS Agent folder as a Codex project in Codex Desktop. Prompt Codex to install or update InterPSS Codex Desktop plugin:

```text
Install(Update) InterPSS Codex plugin
```

Or you can build and install the Codex plugin manually the project root:

```bash
node scripts/build-codex-plugin.mjs
codex plugin marketplace add .
codex plugin add interpss-agent@interpss-workspace
```

Start a new Codex chat and run `$ipss-setup`. The plugin reuses the existing InterPSS MCP implementation and adds sortable result tables and report actions through an interactive MCP Apps card. See
[docs/codex/codex-desktop-plugin.md](docs/codex/codex-desktop-plugin.md).

### Running InterPSS DSH plugin with local LLM

If data security is a concern, you can run the DSH plugin with a local LLM. Running the QWen3.5:9B model using Ollama and with the following DSH configuration has been tested on a MacBook with 36GB VRAM. 

![ipss-dsh-local-llm](./docs/image/ipss-dsh-localLLM-setup.png)

**Please note**: all ipss-agent GUI Tab actions are performed in the local computer, only the chat actions in the Chat Tab are interacted with the LLM. You simulation case data never leaves the local computer.

## User Guide

- InterPSS DSH Plugin user guide [dsh_plugin_user_guide.md](docs/user_guide/dsh_plugin_user_guide.md)
- InterPSS Codex Desktop Plugin user guide [codex_plugin_user_guide.md](docs/codex/user_guide/codex_plugin_user_guide.md)
- InterPSS One-Line Diagram user guide [oneline_diagram_user_guide.md](docs/user_guide/oneline_diagram_user_guide.md)
- InterPSS Loadflow Adjustment user guide [loadflow-adjustment-user-guide.md](docs/user_guide/loadflow-adjustment-user-guide.md)
- Generator OptAdj (redispatch) method [gen_opt_adjustment.md](docs/gen_opt_adjustment.md) / skill `$ipss-adj-optgenp`
- iPSS Agent Chat (Batch) user guide [batch_chat_user_guide.md](docs/user_guide/batch_chat_user_guide.md)

## YouTube Videos

- [iPSS Agent Introduction](https://youtu.be/s0ptZtyrMxI)
- [1 Install InterPSS DSH Plugin and run /ipss-sim](https://youtu.be/iYrE3FnKvK0)
- [2 Run InterPSS in GUI or Chat Model](https://youtu.be/mcmzqWa38iM)
- [3 Run Loadflow Adjustment](https://youtu.be/29OR78WpGKM)
- [4 Use or Create Oneline Diagram](https://youtu.be/dnOhrwHh_6c)

## Release notes

- Latest: [Release-V1.2.1.md](docs/release_note/Release-V1.2.1.md) (`@deepseek-ai/dsh-interpss` / Codex plugin **1.2.1** — OptAdj defaults and config-backed results, ontology contract v6 entity search)
- Earlier: [Release-V1.0.1.md](docs/release_note/Release-V1.0.1.md) (`1.0.1` — standalone `interpss-mcp`); full set in [docs/release_note/](docs/release_note/)

## Reference

| Topic                             | Document                                         |
| --------------------------------- | ------------------------------------------------ |
| Layout, build, JARs, agent skills | [Setup.md](Setup.md)                             |
| `IpssCmd` (Java CLI) usage        | [IpssCmd.md](IpssCmd.md)                         |
| Markdown report generator         | [GenReport.md](GenReport.md)                     |
| DeepSeek Harness DSH plugin       | [InstallDSHPlugin.md](InstallDSHPlugin.md)       |
| Codex Desktop plugin              | [docs/codex/codex-desktop-plugin.md](docs/codex/codex-desktop-plugin.md) |
| Codex Desktop user guide          | [docs/codex/user_guide/codex_plugin_user_guide.md](docs/codex/user_guide/codex_plugin_user_guide.md) |
| InterPSS chat tools               | [docs/interpss-tools.md](docs/interpss-tools.md) |


