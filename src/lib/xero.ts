/**
 * Xero-ready accounting payload & CSV export builder (§05, §14).
 * Structured to match Xero's ACCREC Invoice API & Sales Invoice CSV import schema
 * so a full Xero OAuth2 API sync can be switched on without schema rework.
 */
export interface XeroOrderInput {
  orderNumber: string;
  invoiceNumber: string;
  customerName: string;
  customerEmail: string;
  companyName?: string;
  productName: string;
  divisionSlug: string;
  xeroAccountCode: string;
  configurationSummary: string;
  quantity: number;
  unitPriceExVat: number;
  subtotalExVat: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
  currency: string;
  createdAt: string;
}

export function buildXeroInvoicePayload(input: XeroOrderInput) {
  const invoiceDate = input.createdAt.slice(0, 10);
  const dueDateObj = new Date(input.createdAt);
  dueDateObj.setDate(dueDateObj.getDate() + 14);
  const dueDate = dueDateObj.toISOString().slice(0, 10);

  return {
    Type: "ACCREC",
    Status: "AUTHORISED",
    InvoiceNumber: input.invoiceNumber,
    Reference: input.orderNumber,
    Date: invoiceDate,
    DueDate: dueDate,
    CurrencyCode: input.currency,
    LineAmountTypes: "Exclusive",
    Contact: {
      Name: input.companyName?.trim() || input.customerName || input.customerEmail,
      EmailAddress: input.customerEmail,
    },
    LineItems: [
      {
        Description: `${input.productName} [${input.divisionSlug}] — ${input.configurationSummary}`,
        Quantity: input.quantity,
        UnitAmount: Number(input.unitPriceExVat.toFixed(4)),
        AccountCode: input.xeroAccountCode || "200",
        TaxType: input.vatRate > 0 ? "OUTPUT2" : "NONE",
        TaxAmount: Number(input.vatAmount.toFixed(2)),
        LineAmount: Number(input.subtotalExVat.toFixed(2)),
      },
    ],
    SubTotal: Number(input.subtotalExVat.toFixed(2)),
    TotalTax: Number(input.vatAmount.toFixed(2)),
    Total: Number(input.totalIncVat.toFixed(2)),
  };
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ordersToXeroCsv(
  orders: Array<{
    order_number: string;
    invoice_number: string | null;
    product_name: string;
    division_slug: string;
    subtotal_ex_vat: number;
    vat_amount: number;
    total_inc_vat: number;
    unit_price_ex_vat: number;
    currency: string;
    created_at: string;
    configuration: Record<string, unknown>;
    xero_payload?: Record<string, unknown> | null;
    profiles?: { full_name?: string; email?: string; company_name?: string } | null;
  }>
): string {
  const headers = [
    "*ContactName",
    "EmailAddress",
    "*InvoiceNumber",
    "Reference",
    "*InvoiceDate",
    "*DueDate",
    "*Description",
    "*Quantity",
    "*UnitAmount",
    "*AccountCode",
    "*TaxType",
    "TaxAmount",
    "Currency",
    "TotalIncTax",
  ];

  const rows = orders.map((order) => {
    const contactName =
      order.profiles?.company_name?.trim() ||
      order.profiles?.full_name?.trim() ||
      order.profiles?.email ||
      "Customer";
    const email = order.profiles?.email || "";
    const invNo = order.invoice_number || `INV-${order.order_number}`;
    const invDate = order.created_at.slice(0, 10);
    const dueObj = new Date(order.created_at);
    dueObj.setDate(dueObj.getDate() + 14);
    const dueDate = dueObj.toISOString().slice(0, 10);
    const cfg = order.configuration || {};
    const qty = Number(cfg.quantity || 1);
    const desc = `${order.product_name} (${cfg.widthMm || ""}x${cfg.heightMm || ""}mm, ${cfg.materialName || "Standard"})`;
    const accountCode =
      ((order.xero_payload as { LineItems?: Array<{ AccountCode?: string }> } | null)
        ?.LineItems?.[0]?.AccountCode) || "200";

    return [
      contactName,
      email,
      invNo,
      order.order_number,
      invDate,
      dueDate,
      desc,
      qty,
      Number(order.unit_price_ex_vat).toFixed(4),
      accountCode,
      Number(order.vat_amount) > 0 ? "20% (VAT on Income)" : "No VAT",
      Number(order.vat_amount).toFixed(2),
      order.currency || "GBP",
      Number(order.total_inc_vat).toFixed(2),
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  return [headers.join(","), ...rows].join("\n");
}

