import type { ReplaySession } from './types.js';

export interface Redactor {
  scrub: (value: string) => string;
  replacements: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createRedactor(options: { enabled?: boolean; projectRoots?: string[]; homeDir?: string; customPatterns?: string[] } = {}): Redactor {
  let replacements = 0;
  const roots = [...new Set((options.projectRoots ?? []).filter((root) => root && root !== '/'))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);

  const patterns: Array<{ regex: RegExp; replacement: string | ((...args: any[]) => string) }> = [
    {
      regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      replacement: '[redacted-private-key]',
    },
    {
      regex: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}\b/g,
      replacement: '[redacted-github-token]',
    },
    {
      regex: /\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}\b/g,
      replacement: '[redacted-api-key]',
    },
    {
      regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
      replacement: '[redacted-aws-key]',
    },
    {
      regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
      replacement: '[redacted-slack-token]',
    },
    {
      regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
      replacement: '[redacted-google-key]',
    },
    {
      regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      replacement: '[redacted-jwt]',
    },
    {
      regex: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
      replacement: '$1[redacted-token]',
    },
    {
      regex: /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
      replacement: '$1[redacted-credentials]@',
    },
    {
      regex: /((?:["']?(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd)["']?\s*[:=]\s*["']))([^"'\n]{4,})(["'])/gi,
      replacement: '$1[redacted-secret]$3',
    },
    {
      regex: /\b((?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN|TOKEN|SECRET|CLIENT_SECRET|PASSWORD|PASSWD)\s*=\s*)([^\s"'`]+)/g,
      replacement: '$1[redacted-secret]',
    },
  ];

  if (roots.length) {
    patterns.push({
      regex: new RegExp(`(?:${roots.join('|')})(?=/|[^A-Za-z0-9._~-]|$)`, 'g'),
      replacement: '.',
    });
  }

  if (options.homeDir && options.homeDir !== '/') {
    patterns.push({
      regex: new RegExp(`${escapeRegExp(options.homeDir)}(?=/|[^A-Za-z0-9._~-]|$)`, 'g'),
      replacement: '~',
    });
  }

  for (const source of options.customPatterns ?? []) {
    if (!source.trim()) continue;
    try {
      patterns.push({ regex: new RegExp(source, 'gi'), replacement: '[redacted-custom]' });
    } catch (error) {
      throw new Error(`Invalid --redact-pattern regular expression "${source}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  patterns.push(
    {
      regex: /(?<![\w:/])\/(?:Users|home|private\/tmp|tmp|var\/folders|Volumes)\/[^\s"'`<>|]+/g,
      replacement: '[redacted-path]',
    },
    {
      regex: /(?<![\w:/])\/(?:workspace|workspaces|app|repo|repos|root|mnt|media|etc|usr|opt|var|srv|Applications|Library|System|bin|sbin)\/[^\s"'`<>|]+/g,
      replacement: '[redacted-path]',
    },
    {
      regex: /\b[A-Za-z]:\\(?:[^\\\s"'`<>|]+\\)*[^\s"'`<>|]*/g,
      replacement: '[redacted-path]',
    },
  );

  const scrub = (input: string): string => {
    if (options.enabled === false) return input;
    let value = input;
    for (const { regex, replacement } of patterns) {
      regex.lastIndex = 0;
      value = value.replace(regex, (...args: any[]) => {
        const match = args[0] as string;
        if (match.includes('[redacted')) return match;
        replacements += 1;
        return typeof replacement === 'function' ? replacement(...args) : replacement;
      });
    }
    return value;
  };

  return { scrub, get replacements() { return replacements; } };
}

function walk(value: unknown, scrub: (text: string) => string): unknown {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, scrub));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        scrub(key),
        walk(item, scrub),
      ]),
    );
  }
  return value;
}

export function finalizeRedaction(session: ReplaySession, redactor: Redactor): ReplaySession {
  const clean = walk(session, redactor.scrub) as ReplaySession;
  clean.redaction = {
    enabled: Boolean(session.redaction.enabled),
    replacements: redactor.replacements,
  };
  return clean;
}
