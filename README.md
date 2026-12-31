# dotfiles

This is the home place for my dotfiles.

## 💪 Features

- Entirely bootstrapped
- No dependencies
- `install.sh` to run on new machines.

## Setup

Run:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/StevenJPx2/dotfiles/main/install.sh)"
```

And enjoy! 🎉

## Development

- First ensure you have [`brew` installed](https://brew.sh/).
- [Install `just`](https://github.com/casey/just) if you do not have it installed yet.

### Update Brewfile

```sh
just bundle
```

### New Config Setup

```sh
just create [[name]]
```

This will then create a folder in `configs/` with a default `config.json`.

> [!NOTE]
> If you have a dot-preceding `.` dotfile, for visibility sake, you can replace it with `dot_`.
> Ex: `.tmux.conf` -> `dot_tmux.conf`
> This will auto-translate it to the correct file name.

### Update all configs

```sh
just update
```

This will also diff the files with your current config and ensure you are informed of all the changes you'll be making.

#### Update all configs, skipping the diff

```sh
just update -y
```

### Update a single config

```sh
just update [[name]]
```

### Linux servers

The `linux/oracle-vm` branch adds platform filtering and Linux overrides to
`place_configs.py`: `platforms: ["darwin"]` skips macOS-only packages, and each
config can provide a `linux` object with `install_path`, `pre_install`, and
`post_install` overrides. On a Linux server:

```sh
sudo apt-get install -y just fish
git clone -b linux/oracle-vm https://github.com/StevenJPx2/dotfiles.git ~/Documents/Projects/dotfiles
cd ~/Documents/Projects/dotfiles && just update -y
```

The Linux fish override starts fish for interactive shells via `~/.bashrc` while
leaving non-interactive SSH commands on bash. The OpenCode package stays
macOS-only on this branch so it does not conflict with the server's own config.
