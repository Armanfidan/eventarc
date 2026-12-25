function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Keep routing IDs and invitation tokens inside the link in HTML clients.
export function mailContent(name: string, paragraphs: string[], action: string, url: string) {
  const label = `${action} ${name}`;
  const lines = paragraphs.filter(Boolean);
  return {
    text: [name, ...lines, label, url].join("\n\n"),
    html: [
      `<h2>${escapeHtml(name)}</h2>`,
      ...lines.map((line) => `<p>${escapeHtml(line).replaceAll("\n", "<br>")}</p>`),
      `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`,
    ].join("\n"),
  };
}
