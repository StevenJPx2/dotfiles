# Offline cargo sandbox for wrkhse-check. Build once:
#   docker build -t wrkhse-check:rust <this directory>
# The official rust image ships without clippy and rustfmt, and the sandbox
# has no network, so both are added here. Pin the base by digest after review.
FROM rust:1-bookworm

RUN rustup component add clippy rustfmt \
    && mkdir -p /target /work /usr/local/cargo/registry /usr/local/cargo/git \
    && chown 10001:10001 /target /usr/local/cargo \
        /usr/local/cargo/registry /usr/local/cargo/git

WORKDIR /work
