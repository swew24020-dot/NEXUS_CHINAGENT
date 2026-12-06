# Changelog

All notable NEXUS CODE releases are documented here. The project follows [Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-12-06

### Added

- OpenAI Responses profile protocol and UI label.
- Xingchi `GET /models` and `POST /responses` support with Bearer authentication.
- Responses text output, function calls, function call outputs, and one-round Agent tool calling.
- English project documentation and a hosted product website.
- Versioned installer output under `installers/v0.2.0/`.

### Security

- Provider error details are restricted to status and safe `message`, `code`, and `type` fields.
- API keys are redacted if a gateway echoes one in an error message.

### Verification

- 44 automated tests passing.
- TypeScript/Vite build and Electron smoke passing.
- Windows x64 packaged smoke passing.

## [0.1.0]

Initial NEXUS CODE desktop release with OpenAI-compatible, Anthropic, Ollama, Agent, Git, MCP, browser, and project snapshot workflows.
