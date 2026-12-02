import type { Invoice, Project, ReturnDocument } from '../types';
import { invoiceLineNet, invoiceTotal } from '../utils';

interface ProjectLineOwnership {
  byLine: Map<string, string>;
  scopedProjects: Set<string>;
}

export function projectLineOwners(projects: readonly Project[]) {
  const owners = new Map<string, ProjectLineOwnership>();
  for (const project of projects) {
    for (const { invoiceId, lineIds } of project.invoiceAllocations ?? []) {
      const allocation = owners.get(invoiceId) ?? { byLine: new Map<string, string>(), scopedProjects: new Set<string>() };
      allocation.scopedProjects.add(project.id);
      for (const lineId of lineIds) allocation.byLine.set(lineId, project.id);
      owners.set(invoiceId, allocation);
    }
  }
  return owners;
}

export function projectInvoicePortion(invoice: Invoice, projectId: string, owners?: ProjectLineOwnership) {
  const defaultProject = invoice.projectId && !owners?.scopedProjects.has(invoice.projectId) ? invoice.projectId : undefined;
  const owns = (lineId: string) => (owners?.byLine.get(lineId) ?? defaultProject) === projectId;
  const lines = invoice.items.filter((line) => owns(line.id));
  const full = lines.length > 0 && lines.length === invoice.items.length;
  const selectedNet = lines.reduce((sum, line) => sum + invoiceLineNet(line), 0);
  const invoiceNet = invoice.items.reduce((sum, line) => sum + invoiceLineNet(line), 0);
  const ratio = full ? 1 : invoiceNet > 0 ? selectedNet / invoiceNet : 0;
  const sourceLines = new Map(invoice.items.map((line) => [line.id, line]));
  return {
    lines,
    ratio,
    total: invoiceTotal(invoice) * ratio,
    tax: Number(invoice.tax || 0) * ratio,
    returnRatio(document: ReturnDocument) {
      if (full) return 1;
      let total = 0;
      let selected = 0;
      for (const line of document.items) {
        const source = sourceLines.get(line.originalItemId);
        const value = source && source.qty > 0 ? invoiceLineNet(source) * line.qty / source.qty : 0;
        total += value;
        if (owns(line.originalItemId)) selected += value;
      }
      return total > 0 ? selected / total : 0;
    },
    stockRatio(productId: string, document?: ReturnDocument) {
      if (full) return 1;
      const matching = document
        ? document.items.filter((line) => (line.productId ?? sourceLines.get(line.originalItemId)?.productId) === productId)
          .map((line) => ({ id: line.originalItemId, qty: line.qty }))
        : invoice.items.filter((line) => line.productId === productId);
      const quantity = matching.reduce((sum, line) => sum + line.qty, 0);
      return quantity > 0 ? matching.reduce((sum, line) => sum + (owns(line.id) ? line.qty : 0), 0) / quantity : 0;
    },
  };
}

export function invoiceRelatedProjects(invoice: Invoice, projects: readonly Project[]) {
  const owners = invoice.kind === 'sale' ? projectLineOwners(projects).get(invoice.id) : undefined;
  return projects.flatMap((project) => {
    const direct = project.id === invoice.projectId;
    if (!direct && !owners?.scopedProjects.has(project.id)) return [];
    const lineCount = projectInvoicePortion(invoice, project.id, owners).lines.length;
    return lineCount || (direct && !invoice.items.length && !owners?.scopedProjects.has(project.id))
      ? [{ project, lineCount }]
      : [];
  });
}
