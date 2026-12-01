# Cargo sandbox for wrkhse-check. Build once:
#   docker build -t wrkhse-check:rust <this directory>
# The official rust image ships without clippy and rustfmt, and only the
# fetch kind has network, so both are added here. To bump the base, read
# the multi-arch index digest:
#   curl -fsS https://hub.docker.com/v2/repositories/library/rust/tags/1-bookworm | jq -r .digest
# then replace the digest below and rebuild:
#   docker build -t wrkhse-check:rust <this directory>
FROM rust:1-bookworm@sha256:49b7b30d7c9511319995d1d5f6ad7a1859588064d6d8cb67dac487c548d71d86

RUN rustup component add clippy rustfmt \
    && mkdir -p /target /work /usr/local/cargo/registry /usr/local/cargo/git \
    && chown 10001:10001 /target /usr/local/cargo \
        /usr/local/cargo/registry /usr/local/cargo/git

WORKDIR /work
