# wrkhse-check

A local build queue for the wrkhse repos. One command runs one cargo check
for one repo inside a locked-down, offline Docker container. At most two run
on this machine at once; the rest wait.

> [!WARNING]
> A local result is not evidence. CI is the only evidence until the owner
> approves otherwise. Every run prints that reminder.

## Use

```sh
wrkhse-check ~/Documents/Projects/my-repo clippy
just wrkhse-check ~/Documents/Projects/my-repo fmt
```

The command takes exactly two arguments: a repo path and one of `fmt`,
`clippy`, `test`, `check`. Anything else is rejected with usage and
exit code 2. `test` is recognised and refused (see below).

| Check    | Runs inside the container                                  | Limit |
| -------- | ---------------------------------------------------------- | ----- |
| `fmt`    | `cargo fmt --all --check`                                  | 300s  |
| `clippy` | `cargo clippy --locked --offline --workspace --all-targets -- -D warnings` | 1800s |
| `check`  | `cargo check --locked --offline --workspace --all-targets` | 1800s |
| `test`   | nothing: refused, exit code 3                               | n/a   |

Exit codes: the container's own code when it ran; 2 bad arguments or repo;
3 test refused; 75 queue timeout; 124 timeout; 128+n interrupted by signal n;
1 any other failure.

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
| Network               | `--network none`: no host or internet access               |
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
volumes and `/tmp`. The target volume is keyed by repo path so repos do not
share build output.

### Path validation

The repo path is resolved through symlinks and must be a directory below the
home directory with a `Cargo.toml`. It must not pass through a hidden directory
(`~/.ssh`, `~/.config`) and must not contain a comma, a double quote or a control
character, which would change how `--mount` is parsed.

## Offline caches

The container has no network, so `--locked --offline` needs a committed
`Cargo.lock` and pre-filled caches. A missing crate fails the run with a cargo
error; nothing is downloaded. The owner fills the registry and git volumes
with a deliberate, networked fetch, which downloads sources and runs no build
scripts:

```sh
docker run --rm \
  --mount type=volume,source=wrkhse-check-cargo-registry,target=/usr/local/cargo/registry \
  --mount type=volume,source=wrkhse-check-cargo-git,target=/usr/local/cargo/git \
  --mount type=bind,source="$PWD",target=/work,readonly \
  --user 10001:10001 -e HOME=/tmp -w /work \
  wrkhse-check:rust cargo fetch --locked
```

A `rust-toolchain.toml` that names a toolchain the image lacks fails offline.

## Why test is disabled

Rust tests are arbitrary code. Even `--lib` runs test functions that can spawn
processes, open files and sockets, and use anything the sandbox allows.
Until a safe selection can be enforced mechanically and the owner approves it,
`wrkhse-check <repo> test` prints `test selection not approved`, runs nothing, and
exits with code 3. Enabling it needs an explicit owner decision about which
tests are allowed and how that is enforced.

## Limits and risks

- `fmt`, `clippy` and `check` compile the repo. Build scripts and procedural
  macros of the repo and of its dependencies execute during that, so the
  container is the only barrier. Offline, read-only, capability-free and
  resource-capped, but not a VM boundary: a container escape would run as
  your user's Docker daemon allows.
- Cache volumes are shared by all repos. A repo that corrupts the registry or
  git cache affects the others. Remove the volumes to reset them.
- The base image tag is mutable until the Dockerfile pins a digest.
- A hard-killed wrapper cannot clean up. The container still ends at its time
  limit, the waiter keeps the slot until then, and the next run prunes it.
- If the Docker daemon stops, the waiter exits and the slot frees at once,
  whether or not a container survives the restart.
- Two runs on the same repo share a target volume; cargo serialises them with
  its own file lock.
- The package was written without being run. First use is the real test of
  the Docker flags, the volume ownership and the nested cache mounts.
