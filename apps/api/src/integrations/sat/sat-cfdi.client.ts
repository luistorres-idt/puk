export const SAT_CFDI_SOAP_ENDPOINT =
  'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';
const SAT_CFDI_SOAP_ACTION = 'http://tempuri.org/IConsultaCFDIService/Consulta';
const DEFAULT_SAT_TIMEOUT_MS = 6000;

export interface SatCfdiVerificationInput {
  readonly issuerRfc: string;
  readonly recipientRfc: string;
  readonly total: string;
  readonly uuid: string;
}

export interface SatCfdiVerificationResult {
  readonly status: 'VERIFIED_ACTIVE' | 'CANCELLED' | 'NOT_FOUND' | 'UNAVAILABLE';
  readonly statusCode: string | null;
  readonly estado: string | null;
  readonly esCancelable: string | null;
  readonly estatusCancelacion: string | null;
  readonly validacionEfos: string | null;
  readonly checkedAt: Date;
}

export interface SatCfdiVerificationPort {
  verify(input: SatCfdiVerificationInput): Promise<SatCfdiVerificationResult>;
}

export interface SatCfdiSoapClientOptions {
  readonly endpoint?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

function extractTagValue(xml: string, tagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    'i',
  );
  const match = xml.match(regex);
  if (!match?.[1]) return null;
  const decoded = decodeXmlEntities(match[1]).trim();
  return decoded.length > 0 ? decoded : null;
}

function buildSoapEnvelope(input: SatCfdiVerificationInput): string {
  const expression = `?re=${input.issuerRfc.trim().toUpperCase()}&rr=${input.recipientRfc.trim().toUpperCase()}&tt=${input.total.trim()}&id=${input.uuid.trim().toUpperCase()}`;
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">',
    '<soapenv:Header/>',
    '<soapenv:Body>',
    '<tem:Consulta>',
    `<tem:expresionImpresa>${escapeXml(expression)}</tem:expresionImpresa>`,
    '</tem:Consulta>',
    '</soapenv:Body>',
    '</soapenv:Envelope>',
  ].join('');
}

function unavailableResult(checkedAt: Date): SatCfdiVerificationResult {
  return {
    status: 'UNAVAILABLE',
    statusCode: null,
    estado: null,
    esCancelable: null,
    estatusCancelacion: null,
    validacionEfos: null,
    checkedAt,
  };
}

export function parseSatSoapResponse(xml: string, checkedAt = new Date()): SatCfdiVerificationResult {
  const statusCode = extractTagValue(xml, 'CodigoEstatus');
  const estado = extractTagValue(xml, 'Estado');
  const esCancelable = extractTagValue(xml, 'EsCancelable');
  const estatusCancelacion = extractTagValue(xml, 'EstatusCancelacion');
  const validacionEfos = extractTagValue(xml, 'ValidacionEFOS');

  if (!statusCode && !estado) {
    return unavailableResult(checkedAt);
  }

  const normalizedEstado = estado?.toLowerCase() ?? '';
  let status: SatCfdiVerificationResult['status'];
  if (normalizedEstado === 'vigente') {
    status = 'VERIFIED_ACTIVE';
  } else if (normalizedEstado === 'cancelado') {
    status = 'CANCELLED';
  } else if (
    normalizedEstado.includes('no encontrado') ||
    statusCode?.toUpperCase().includes('602')
  ) {
    status = 'NOT_FOUND';
  } else {
    status = 'UNAVAILABLE';
  }

  return {
    status,
    statusCode,
    estado,
    esCancelable,
    estatusCancelacion,
    validacionEfos,
    checkedAt,
  };
}

export class SatCfdiSoapClient implements SatCfdiVerificationPort {
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: SatCfdiSoapClientOptions = {}) {
    this.endpoint = options.endpoint ?? SAT_CFDI_SOAP_ENDPOINT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SAT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async verify(input: SatCfdiVerificationInput): Promise<SatCfdiVerificationResult> {
    const checkedAt = new Date();
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${SAT_CFDI_SOAP_ACTION}"`,
        },
        body: buildSoapEnvelope(input),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return unavailableResult(checkedAt);
      }

      const xml = await response.text();
      return parseSatSoapResponse(xml, checkedAt);
    } catch {
      return unavailableResult(checkedAt);
    }
  }
}
