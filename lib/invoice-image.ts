type InvoiceImageType = 'image/jpeg' | 'image/png';

async function renderInvoiceImage(paper: HTMLElement, type: InvoiceImageType): Promise<Blob> {
  const { toCanvas } = await import('html-to-image');
  await document.fonts.ready;
  const { width, height } = paper.getBoundingClientRect();
  if (width <= 0 || height <= 0) throw new Error('The invoice paper is not visible.');

  // Preserve print proportions while keeping long invoices within canvas limits.
  const pixelRatio = Math.min(3, 8192 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
  const canvas = await toCanvas(paper, {
    backgroundColor: '#fff',
    pixelRatio,
    preferredFontFormat: 'woff2',
    style: { margin: '0', boxShadow: 'none' },
    filter: (node) => !(node instanceof Element && node.matches('.screen-only, .screen-editor')),
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === type) resolve(blob);
      else reject(new Error('The browser could not encode the invoice image.'));
    }, type, type === 'image/jpeg' ? 0.95 : undefined);
  });
}

export async function downloadInvoiceImage(paper: HTMLElement, invoiceNumber: string) {
  const blob = await renderInvoiceImage(paper, 'image/jpeg');
  const filename = invoiceNumber.replace(/[<>:"/\\|?*]/g, '-').trim();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename ? `invoice-${filename}.jpg` : 'invoice.jpg';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function canCopyInvoiceImage() {
  return typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';
}

export async function copyInvoiceImage(paper: HTMLElement) {
  // Pass the pending PNG so clipboard access starts during the button click.
  const image = renderInvoiceImage(paper, 'image/png');
  void image.catch(() => {});
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
}
