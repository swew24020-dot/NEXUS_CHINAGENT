# NEXUS CODE installers

Installers are organized by semantic version:

```text
installers/
└── v0.2.0/
    ├── NEXUS CODE Setup 0.2.0.exe
    ├── NEXUS CODE Setup 0.2.0.exe.blockmap
    ├── SHA256SUMS.txt
    └── README.md
```

Run `npm run installer` to build the current version. The version is read from `package.json`, and the output folder is selected automatically by `scripts/build-installer.cjs`.

The unpacked executable is a build-time smoke-test artifact and is kept outside the canonical release folder. Large generated binaries are intentionally ignored by Git. Publish them as GitHub Release assets rather than committing a 300+ MB installer into the source repository.
