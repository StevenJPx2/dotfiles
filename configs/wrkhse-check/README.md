# wrkhse-check

A local build queue for the wrkhse repos. One command runs one cargo check
for one repo inside a locked-down Docker container, offline except `fetch`. At
most two run on this machine at once; the rest wait.

> [!WARNING]
> A local result is not evidence. CI is the only evidence until the owner
> approves otherwise. Every run prints that reminder.

## Use

```sh
wrkhse-check ~/Documents/Projects/my-repo clippy
just wrkhse-check ~/Documents/Projects/my-repo fmt
```

The command takes exactly two arguments: a repo path and one of `fmt`,
`clippy`, `test`, `check`, `fetch`. Anything else is rejected with usage and
exit code 2.

| Check    | Runs inside the container                                  | Limit |
| -------- | ---------------------------------------------------------- | ----- |
| `fmt`    | `cargo fmt --all --check`                                  | 300s  |
| `clippy` | `cargo clippy --locked --offline --workspace --all-targets -- -D warnings` | 1800s |
| `check`  | `cargo check --locked --offline --workspace --all-targets` | 1800s |
| `test`   | `cargo test --locked --offline --workspace`                | 1800s |
| `fetch`  | `cargo fetch --locked`, with network                       | 600s  |

Tests run arbitrary code, contained by the same sandbox as every other kind.
A test that needs the network or writes into the repo fails there. Only
`cargo-mutants` is refused: it is not one of the kinds, so the allowlist
rejects it, and mutation runs stay CI-only.

Exit codes: the container's own code when it ran; 2 bad arguments or repo;
75 queue timeout; 124 timeout; 128+n interrupted by signal n; 1 any other
failure.

## Install

```sh
just update wrkhse-check
docker build -t wrkhse-check:rust ~/.local/share/wrkhse-check
```

`just update` copies the package to `~/.local/share/wrkhse-check`, marks the script
executable and links it as `~/.local/bin/wrkhse-check`. The image build is a
one-time owner step: the official rust image has no clippy or rustfmt, and the
sandbox cannot download them. The script stops with the build command when the
image is missing.

The runtime is the Docker CLI against OrbStack. Its VM needs at least 16 GB of
memory so two 8 GB runs fit at once.

### Image

The Dockerfile pins the base image by digest:
`rust:1-bookworm@sha256:49b7b30d7c9511319995d1d5f6ad7a1859588064d6d8cb67dac487c548d71d86`.
To bump it, read the current digest, edit the Dockerfile and rebuild:

```sh
curl -fsS https://hub.docker.com/v2/repositories/library/rust/tags/1-bookworm \
  | jq -r .digest
```

## Design

```mermaid
flowchart LR
    Cmd["wrkhse-check<br/>repo kind"] -->|validated| Lock["flock slot<br/>2 slots"]
    Lock -->|slot held| Create["docker create<br/>start"]
    Create --> Waiter["docker wait<br/>holds the lock fd"]
    Create --> Logs["docker logs<br/>--follow"]
    Waiter -->|exit code| Cleanup["kill, wait, rm"]
    Cleanup -->|container stopped| Free["slot free"]
```

1. Arguments and the repo path are validated before anything else happens.
2. The wrapper takes one of two advisory lock files in
   `~/.local/state/wrkhse-check/` with non-blocking `flock` calls, polling every
   0.5s for up to 900s. If both stay busy it fails with exit code 75 and shows
   who holds them. Waiting is by polling, so the order of waiters is not
   first-in first-out.
3. The wrapper creates the container under a random name
   (`wrkhse-check-<16 hex>`), starts it, and spawns `docker container wait` in its
   own session, passing the lock file descriptor to it. `flock` locks belong to the
   open file description, so the waiter keeps the slot even if the wrapper is
   killed. The slot frees only when the container has stopped and the waiter
   exits.
4. On normal exit, timeout, SIGINT, SIGTERM or SIGHUP the wrapper kills the
   container, waits for it to stop, and removes it with its anonymous volumes.
   Signals are ignored while cleanup runs.
5. Containers are removed explicitly, not with `--rm`: auto-removal races with
   `docker wait` and can lose the exit code. Each run also prunes labelled
   containers older than an hour, which covers a wrapper killed by SIGKILL.

## Sandbox

| Control               | Value                                                  |
| --------------------- | ------------------------------------------------------ |
| Network               | `--network none`; `fetch`: bridge                         |
| Memory                | `--memory 8g --memory-swap 8g`                             |
| CPU and jobs          | `--cpus 6`, `CARGO_BUILD_JOBS=6`                          |
| Processes             | `--pids-limit 1024`, `--init`                            |
| Privileges            | `--cap-drop ALL`, `no-new-privileges`, uid 10001             |
| Repo                  | bind mount at `/work`, read-only                          |
| Build output          | named volume `wrkhse-check-target-<repo>-<hash>` at `/target` |
| Registry and git      | named volumes `wrkhse-check-cargo-registry`, `wrkhse-check-cargo-git` |
| Scratch               | `/tmp` tmpfs, 2g                                          |
| Docker socket         | never mounted                                          |
| Image pull            | `--pull never`                                             |
| Time                  | `timeout --kill-after=20` inside, limit + 60s on the host |

The host never writes to the repo. Cargo writes only to `/target`, the two cache
volumes and `/tmp`; `fetch` writes only to the two cache volumes. `fetch` is the
one kind with network, and it runs no build scripts. Every other kind runs with
`--network none` and `CARGO_NET_OFFLINE`. The target volume is keyed by repo path
so repos do not share build output.

### Path validation

The repo path is resolved through symlinks and must be a directory below the
home directory with a `Cargo.toml`. It must not pass through a hidden directory
(`~/.ssh`, `~/.config`) and must not contain a comma, a double quote or a control
character, which would change how `--mount` is parsed.

## Offline caches

Every kind except `fetch` has no network, so `--locked --offline` needs a
committed `Cargo.lock` and filled caches. Run `wrkhse-check <repo> fetch` first
and again after `Cargo.lock` changes. An offline kind fails with a cargo error
on a missing crate; nothing is downloaded.

```sh
wrkhse-check ~/Documents/Projects/my-repo fetch
```

A `rust-toolchain.toml` that names a toolchain the image lacks fails offline.

## Limits and risks

- `clippy`, `check` and `test` compile the repo, and `test` also runs its tests.
  Build scripts, procedural macros and test code of the repo and of its
  dependencies execute, so the container is the only barrier. Offline,
  read-only, capability-free and resource-capped, but not a VM boundary: a
  container escape would run as your user's Docker daemon allows.
- `fetch` has network but runs no build scripts. It downloads crate sources
  into the shared cache volumes.
- Cache volumes are shared by all repos. A repo that corrupts the registry or
  git cache affects the others. Remove the volumes to reset them.
- A hard-killed wrapper cannot clean up. The container still ends at its time
  limit, the waiter keeps the slot until then, and the next run prunes it.
- If the Docker daemon stops, the waiter exits and the slot frees at once,
  whether or not a container survives the restart.
- Two runs on the same repo share a target volume; cargo serialises them with
  its own file lock.
- The package was written without being run. First use is the real test of
  the Docker flags, the volume ownership and the nested cache mounts.
