const MYSQL_ESCAPES: Record<string, string> = {
  "\u0000": "\\0",
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\r": "\\r",
  "\u001a": "\\Z",
  '"': '\\"',
  "'": "\\'",
  "\\": "\\\\",
};

/** mysql2 / sqlstring escaping of a string value (without the surrounding quotes). */
export function mysqlEscape(v: string): string {
  let out = "";
  for (const c of v) out += MYSQL_ESCAPES[c] ?? c;
  return out;
}

/** PostgreSQL standard-conforming string escaping (without the surrounding quotes). */
export function pgEscape(v: string): string {
  return v.replace(/'/g, "''");
}
