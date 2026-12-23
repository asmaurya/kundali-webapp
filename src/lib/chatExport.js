export function buildChatExport(conversation, astrologer = null) {
  return {
    exportedAt: new Date().toISOString(),
    astrologerName: astrologer?.name || null,
    chat: conversation,
  };
}

export function chatExportFilename(title) {
  const slug = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return `${slug || 'chat'}.json`;
}

export function downloadChatJson(conversation, astrologer) {
  const payload = buildChatExport(conversation, astrologer);
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = chatExportFilename(conversation?.title);
  anchor.click();
  URL.revokeObjectURL(url);
}
