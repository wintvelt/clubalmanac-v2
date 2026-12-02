// WP58 — een kleine YAML-lezer voor de workflows in .github/workflows/.
//
// Genoeg voor de vorm die GitHub Actions gebruikt: mappings, lijsten (ook
// met een mapping per item), blokteksten (`|` en `>`), korte lijsten
// (`[main]`), aanhalingstekens en commentaar. Geen ankers, geen tags, geen
// meerdere documenten. Wat hij niet kent, geeft een fout in plaats van een
// stille verkeerde uitkomst.

export type Yaml = string | number | boolean | null | Yaml[] | { [key: string]: Yaml };

type Line = { indent: number; text: string; no: number };

function stripComment(s: string): string {
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]!))) {
      return s.slice(0, i).trimEnd();
    }
  }
  return s.trimEnd();
}

function scalar(raw: string): Yaml {
  const s = raw.trim();
  if (s === "" || s === "~" || s === "null") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    return inner === "" ? [] : inner.split(",").map((x) => scalar(x));
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const out: Record<string, Yaml> = {};
    if (inner === "") return out;
    for (const part of inner.split(",")) {
      const at = part.indexOf(":");
      out[part.slice(0, at).trim()] = scalar(part.slice(at + 1));
    }
    return out;
  }
  return s;
}

/** `key: value` of `key:`; null als de regel geen sleutel heeft. */
function keyOf(text: string): { key: string; rest: string } | null {
  const m = /^("[^"]*"|'[^']*'|[^\s:'"][^:]*?)\s*:(?:\s+(.*))?$/.exec(text);
  if (!m) return null;
  const key = m[1]!.replace(/^["']|["']$/g, "");
  return { key, rest: (m[2] ?? "").trim() };
}

export function parseYaml(src: string): Yaml {
  const raw = src.split("\n");
  const lines: Line[] = [];
  raw.forEach((l, no) => {
    if (l.trim() === "" || l.trim().startsWith("#")) {
      lines.push({ indent: -1, text: "", no });
      return;
    }
    lines.push({ indent: /^( *)/.exec(l)![1]!.length, text: l, no });
  });
  let pos = 0;

  const skipBlank = () => {
    while (pos < lines.length && lines[pos]!.indent < 0) pos++;
  };

  /** Een bloktekst (`|` of `>`) onder een regel met inspringing `parent`. */
  function block(parent: number, folded: boolean): string {
    const body: string[] = [];
    let indent = -1;
    while (pos < lines.length) {
      const l = lines[pos]!;
      if (l.indent >= 0 && l.indent <= parent) break;
      if (l.indent < 0) {
        // Lege regel (of een regel die met # begint: in een bloktekst is dat tekst).
        const original = raw[l.no]!;
        if (original.trim() === "") body.push("");
        else {
          const lead = /^( *)/.exec(original)![1]!.length;
          if (lead <= parent) break;
          if (indent < 0) indent = lead;
          body.push(original.slice(indent));
        }
        pos++;
        continue;
      }
      if (indent < 0) indent = l.indent;
      body.push(l.text.slice(indent));
      pos++;
    }
    while (body.length && body[body.length - 1] === "") body.pop();
    return folded ? body.join(" ") : body.join("\n") + "\n";
  }

  function value(rest: string, parent: number): Yaml {
    if (rest === "|" || rest === "|-" || rest === "|+" || rest === ">" || rest === ">-") {
      return block(parent, rest.startsWith(">"));
    }
    if (rest !== "") return scalar(stripComment(rest));
    skipBlank();
    if (pos >= lines.length || lines[pos]!.indent <= parent) {
      // Een lijst mag op dezelfde inspringing staan als zijn sleutel.
      if (pos < lines.length && lines[pos]!.indent === parent && lines[pos]!.text.trimStart().startsWith("- ")) {
        return node(parent);
      }
      return null;
    }
    return node(lines[pos]!.indent);
  }

  function node(indent: number): Yaml {
    skipBlank();
    const first = lines[pos]!;
    if (first.text.trimStart().startsWith("- ") || first.text.trim() === "-") return list(indent);
    return map(indent);
  }

  function list(indent: number): Yaml[] {
    const out: Yaml[] = [];
    for (;;) {
      skipBlank();
      if (pos >= lines.length) break;
      const l = lines[pos]!;
      if (l.indent !== indent || !(l.text.trimStart().startsWith("- ") || l.text.trim() === "-")) break;
      const after = stripComment(l.text.slice(indent + 1)).replace(/^ +/, "");
      const itemIndent = indent + (l.text.slice(indent).length - l.text.slice(indent + 1).replace(/^ +/, "").length);
      const kv = keyOf(after);
      if (kv && !after.startsWith('"') && !after.startsWith("'")) {
        // `- key: value`, eventueel gevolgd door meer sleutels op itemIndent.
        lines[pos] = { indent: itemIndent, text: " ".repeat(itemIndent) + after, no: l.no };
        out.push(map(itemIndent));
      } else {
        pos++;
        out.push(after === "" ? value("", indent) : scalar(after));
      }
    }
    return out;
  }

  function map(indent: number): { [key: string]: Yaml } {
    const out: { [key: string]: Yaml } = {};
    for (;;) {
      skipBlank();
      if (pos >= lines.length) break;
      const l = lines[pos]!;
      if (l.indent !== indent) {
        if (l.indent > indent) throw new Error(`YAML: onverwachte inspringing op regel ${l.no + 1}: ${l.text}`);
        break;
      }
      const text = stripComment(l.text.slice(indent));
      if (text.startsWith("- ")) break;
      const kv = keyOf(text);
      if (!kv) throw new Error(`YAML: geen sleutel op regel ${l.no + 1}: ${l.text}`);
      pos++;
      out[kv.key] = value(kv.rest, indent);
    }
    return out;
  }

  skipBlank();
  return pos < lines.length ? node(lines[pos]!.indent) : null;
}
