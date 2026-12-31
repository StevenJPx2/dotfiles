from typing import TypedDict


class PlatformConfig(TypedDict, total=False):
    install_path: str
    pre_install: str
    post_install: str


class ConfigDict(TypedDict, total=False):
    install_path: str
    pre_install: str
    post_install: str
    platforms: list[str]
    linux: PlatformConfig
    darwin: PlatformConfig
