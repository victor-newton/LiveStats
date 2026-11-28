"""Foto (avatar) do canal de cada live (D68): so LEITURA. Quem busca e grava e o worker-lives; a api serve a copia guardada.

Nada aqui chama plataforma nenhuma: o navegador de quem abre o painel so fala com o proprio LiveStats.
"""

from __future__ import annotations

import sqlite3

VERSION_LEN = 8  # prefixo do sha256 usado como versao (cache-busting do ?v= no painel)


def versions(conn: sqlite3.Connection) -> dict[tuple[str, str], str]:
    """(plataforma, ref) -> versao curta da foto. So as colunas leves: os bytes nunca saem aqui."""
    rows = conn.execute("SELECT platform, ref, substr(sha256, 1, ?) FROM channel_avatar", (VERSION_LEN,)).fetchall()
    return {(r[0], r[1]): r[2] for r in rows}


def version_of(conn: sqlite3.Connection, platform: str, ref: str) -> str | None:
    row = conn.execute(
        "SELECT substr(sha256, 1, ?) FROM channel_avatar WHERE platform = ? AND ref = ?", (VERSION_LEN, platform, ref)
    ).fetchone()
    return row[0] if row else None


def etag_matches(header: str | None, sha256: str) -> bool:
    """If-None-Match: lista de ETags (fracos ou fortes) ou `*`."""
    if not header:
        return False
    for part in header.split(","):
        tag = part.strip()
        if tag == "*" or tag.removeprefix("W/").strip('"') == sha256:
            return True
    return False
