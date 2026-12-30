import { describe, expect, it, vi } from 'vitest';
import { SatCfdiSoapClient, parseSatSoapResponse } from './sat-cfdi.client.js';

const sampleInput = {
  issuerRfc: 'AAA010101AAA',
  recipientRfc: 'BBB020202BBB',
  total: '5800.00',
  uuid: 'FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
};

function soapResponse(fields: {
  codigoEstatus: string;
  estado: string;
  esCancelable?: string;
  estatusCancelacion?: string;
  validacionEfos?: string;
}): string {
  return `
    <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
      <s:Body>
        <ConsultaResponse xmlns="http://tempuri.org/">
          <ConsultaResult xmlns:a="http://schemas.datacontract.org/2004/07/Sat.Cfdi.Negocio.ConsultaCfdi.Servicio">
            <a:CodigoEstatus>${fields.codigoEstatus}</a:CodigoEstatus>
            <a:EsCancelable>${fields.esCancelable ?? ''}</a:EsCancelable>
            <a:Estado>${fields.estado}</a:Estado>
            <a:EstatusCancelacion>${fields.estatusCancelacion ?? ''}</a:EstatusCancelacion>
            <a:ValidacionEFOS>${fields.validacionEfos ?? '200'}</a:ValidacionEFOS>
          </ConsultaResult>
        </ConsultaResponse>
      </s:Body>
    </s:Envelope>
  `;
}

describe('SatCfdiSoapClient', () => {
  it('parses Vigente response and escapes SOAP expression', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      expect(body).toContain(
        '?re=AAA010101AAA&amp;rr=BBB020202BBB&amp;tt=5800.00&amp;id=FDBB0E11-D413-48C9-A945-A09D5F3C4ACE',
      );
      return new Response(
        soapResponse({
          codigoEstatus: 'S - Comprobante obtenido satisfactoriamente.',
          estado: 'Vigente',
          esCancelable: 'Cancelable sin aceptación',
          validacionEfos: '200',
        }),
        { status: 200 },
      );
    });

    const client = new SatCfdiSoapClient({ fetchImpl: fetchMock as typeof fetch });
    const result = await client.verify(sampleInput);
    expect(result).toMatchObject({
      status: 'VERIFIED_ACTIVE',
      estado: 'Vigente',
      esCancelable: 'Cancelable sin aceptación',
      estatusCancelacion: null,
      validacionEfos: '200',
    });
  });

  it('parses Cancelado, No Encontrado, and EFOS 100 alerts', () => {
    const cancelled = parseSatSoapResponse(
      soapResponse({
        codigoEstatus: 'S - Comprobante obtenido satisfactoriamente.',
        estado: 'Cancelado',
        estatusCancelacion: 'Plazo vencido',
        validacionEfos: '100',
      }),
    );
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      estado: 'Cancelado',
      estatusCancelacion: 'Plazo vencido',
      validacionEfos: '100',
    });

    const notFound = parseSatSoapResponse(
      soapResponse({
        codigoEstatus: 'N - 602: Comprobante no encontrado.',
        estado: 'No Encontrado',
      }),
    );
    expect(notFound.status).toBe('NOT_FOUND');
  });

  it('degrades gracefully to UNAVAILABLE on HTTP errors, malformed XML, or timeouts', async () => {
    const httpErrorClient = new SatCfdiSoapClient({
      fetchImpl: vi.fn(async () => new Response('boom', { status: 503 })) as typeof fetch,
    });
    expect((await httpErrorClient.verify(sampleInput)).status).toBe('UNAVAILABLE');

    const malformedClient = new SatCfdiSoapClient({
      fetchImpl: vi.fn(async () => new Response('<invalid/>', { status: 200 })) as typeof fetch,
    });
    expect((await malformedClient.verify(sampleInput)).status).toBe('UNAVAILABLE');

    const timeoutClient = new SatCfdiSoapClient({
      fetchImpl: vi.fn(async () => {
        throw new Error('aborted');
      }) as typeof fetch,
    });
    expect((await timeoutClient.verify(sampleInput)).status).toBe('UNAVAILABLE');
  });
});
