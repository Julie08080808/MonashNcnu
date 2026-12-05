const CREDENTIAL_LABEL = /(\b(?:authorization|api[_ -]?key|(?:access[_ -]?|refresh[_ -]?)?token|service[_ -]?role(?:[_ -]?key)?|secret(?:[_ -]?key)?|jwt|password)\b["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:bearer\s+)?[^\s,;}\]]+)/gi;

export function logRealtimeIssue(subscription, status, error) {
    const message = typeof error === "string" ? error : error?.message;
    let detail = "No error detail was supplied.";
    if (typeof message === "string" && message.trim()) {
        detail = message
            .replace(CREDENTIAL_LABEL, "$1[redacted]")
            .replace(/\b(?:bearer\s+[\w.-]+|sb_(?:secret|publishable)_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[\w-]{32,})\b/gi, "[redacted]")
            .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL redacted]")
            .replace(/[\u0000-\u001f\u007f]+/g, " ")
            .trim()
            .slice(0, 280);
    }
    console.warn("[" + subscription + "]", status, detail);
}
