function oc-oracle --description 'Open OpenCode on the Oracle VM'
    set -l port 49374
    set -l host opencode-oracle
    set -l url http://127.0.0.1:$port

    # Keep a background SSH tunnel to the VM's localhost-only OpenCode server.
    if not lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1
        ssh -f -N -o ExitOnForwardFailure=yes -L $port:127.0.0.1:$port $host
        or return
        sleep 1
    end

    # Cache the server password locally (mode 600); delete the file to refresh it.
    set -l data_dir (set -q XDG_DATA_HOME; and echo $XDG_DATA_HOME; or echo $HOME/.local/share)/opencode-oracle
    set -l pw_file $data_dir/password
    if not test -s $pw_file
        mkdir -p $data_dir
        ssh $host "sudo sed -n 's/^OPENCODE_PASSWORD=//p' /etc/opencode/opencode.env" > $pw_file
        or return
        chmod 600 $pw_file
    end
    set -l password (cat $pw_file)
    if test -z "$password"
        echo "oc-oracle: could not read OPENCODE_PASSWORD from $host" >&2
        rm -f $pw_file
        return 1
    end

    # Default to the server's workspace; pass a VM path to open another project.
    set -l dir /srv/opencode/workspace
    if test (count $argv) -gt 0
        set dir $argv[1]
        set -e argv[1]
    end

    set -lx OPENCODE_PASSWORD $password
    command opencode --server $url $argv $dir
end
