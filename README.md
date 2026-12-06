# NEXUS CODE

**NEXUS CODE** is an open-source AI coding workspace for Windows. It connects local projects to the model provider you choose and keeps the important parts visible: context, tool calls, file diffs, approvals, and test results.

[Project website](https://nexus-code-workspace.jocosegiraffe64.chatgpt.site) · [GitHub repository](https://github.com/swew24020-dot/NEXUS_CHINAGENT) · [MIT License](LICENSE)

> The hosted website is a private owner preview at the moment. The desktop application and its source code are public.

## What it does

- **Agent mode with guarded changes.** Read-only inspection comes first. Every file creation or edit can be previewed and confirmed before it is applied.
- **Provider freedom.** Use OpenAI-compatible APIs, OpenAI Responses API, Anthropic, Ollama, or a local gateway from the same profile panel.
- **Xingchi Responses support.** Select `OpenAI Responses`, use `https://api.xingchiapi.com/v1`, and choose `gpt-6-astra`. NEXUS calls `GET /models` and `POST /responses` with `Authorization: Bearer <key>` and keeps the base path intact.
- **Project tools.** Read files, search code, inspect Git, run approved tests, and write or edit workspace files through the existing Agent loop.
- **Local-first security.** API keys are kept in Electron `safeStorage`/Windows DPAPI. Hidden paths, symlinks, unsafe commands, and shell operators are constrained.
- **Desktop workflow.** Chat, Ask, Plan, and Agent modes share project history, snapshots, attachments, MCP tools, and an embedded Playwright browser.

## Quick start

Requirements: Windows 10/11 and Node.js 22 or newer.

```powershell
npm install
npm test
npm run dev
```

For a production build and a versioned Windows installer:

```powershell
npm run build
npm run smoke
npm run installer
```

The Windows x64 NSIS installer is written to `installers/v<version>/`, for example `installers/v0.2.0/NEXUS CODE Setup 0.2.0.exe`. Unsigned builds use the default Electron icon and are intended for local testing. Previous installer folders are kept as release history.

## Versioning

NEXUS CODE follows semantic versioning. Patch releases contain fixes, minor releases add backwards-compatible features, and major releases may include breaking changes. The current release is **0.2.0**, the first release with the Xingchi OpenAI Responses adapter.

## Configure Xingchi

1. Open **Settings** and create a new provider profile.
2. Set **Protocol** to **OpenAI Responses**.
3. Set **Base URL** to `https://api.xingchiapi.com/v1`.
4. Enter your model, for example `gpt-6-astra`, and your API key.
5. Use **List models** or **Test profile**.

The Responses adapter maps system instructions, user/assistant history, `output_text`, `function_call`, and `function_call_output` into the existing Agent loop. Streaming is intentionally left for a later iteration; normal text and one tool-calling round are supported.

## Other providers

For OpenAI-compatible gateways such as DeepSeek, Qwen, GLM, Kimi, OpenRouter, LM Studio, or llama.cpp, choose **OpenAI-compatible** and use the service's base URL. For Anthropic, choose **Anthropic** and use `https://api.anthropic.com/v1`. For local Ollama, use the default `http://127.0.0.1:11434/v1` profile and enable tools only for models that support them.

## Project modes

- **Chat** — direct conversation with the selected model.
- **Ask** — read-only project analysis.
- **Plan** — produce a plan without modifying files.
- **Agent** — use bounded tools and request confirmation for writes.

The app also includes project switching, SQLite history, snapshots, Git inspection, MCP servers, attachments, proxy support, update checks, and a local Playwright browser session.

## Tests and status

```text
npm test       44 tests passing
npm run build  TypeScript check and Vite production build
npm run smoke  Electron, SQLite, DPAPI, and browser smoke checks
```

The current Windows x64 installer was verified with the packaged `NEXUS CODE.exe --smoke-test`. See [CHANGELOG.md](CHANGELOG.md), [installers/README.md](installers/README.md), and [PROGRESS.md](PROGRESS.md) for release history, artifact paths, and known verification limits.

## Security notes

- Never commit `.env`, API keys, provider exports, or application data.
- Error messages expose only safe provider status and `error.message/code/type`; keys are redacted if a gateway echoes one.
- Real provider credentials are not included in tests or this repository.
- Review every Agent write before approving it.

## License

NEXUS CODE is released under the [MIT License](LICENSE).
