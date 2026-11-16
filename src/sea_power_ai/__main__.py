"""Offline CLI metadata scaffold. Does not launch a service, game or model request."""
import argparse

from . import __version__


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sea Power AI development scaffold; runtime service is not implemented."
    )
    parser.add_argument("--version", action="version", version=__version__)
    parser.parse_args()
    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
