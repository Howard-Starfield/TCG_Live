## Packaging a Windows release

Build on x64 Windows with the repository's supported Node and npm, Python 3.11+, the Windows .NET Framework compiler, and the Visual C++ x64 CRT redistributable build files. Run `npm ci` and `npm run build:all`, then `python portable/package.py 1.0.1` with the intended version. The packager verifies the pinned Node and PostgreSQL archives, includes production dependencies, and writes the ZIP and signed manifest under `.local/portable-build/<version>/`.

The signer uses the Ed25519 key protected by Windows DPAPI for the releasing account under `%LOCALAPPDATA%/TCG Live Release`. The public key ships with the app. `node portable/sign-release.mjs init` initializes the first release only. Preserve the releasing account's DPAPI recovery material and key file privately. Existing clients require manifests signed by the matching key.

Test the extracted EXE, database shutdown and a signed upgrade with existing data. Publish both generated files as assets on the same stable GitHub Release, tagged `v<version>`. A draft or prerelease does not reach stable clients. The launcher applies a verified application directory on next launch and preserves the preceding version. The native bootstrap reads `current.txt` and requires compatible release bundles to keep the same layout.
