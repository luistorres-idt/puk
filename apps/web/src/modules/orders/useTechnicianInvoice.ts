import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { unref, type MaybeRef } from 'vue';
import type { ValidateTechnicianInvoice } from '@puk/contracts';
import {
  fetchTechnicianInvoiceContext,
  sendTechnicianInvoiceEmail,
  uploadTechnicianInvoicePaymentReceipt,
  uploadTechnicianInvoicePdf,
  validateTechnicianInvoice,
  verifyTechnicianInvoiceSat,
} from './technician-invoice.api.js';

export function useTechnicianInvoice(
  orderId: MaybeRef<string>,
  enabled?: MaybeRef<boolean>,
) {
  const queryClient = useQueryClient();

  const invalidateOrderMeta = (id: string) => {
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['order', id] });
    queryClient.invalidateQueries({ queryKey: ['order-audit', id] });
  };

  const contextQuery = useQuery({
    queryKey: ['order-technician-invoice', orderId],
    queryFn: () => fetchTechnicianInvoiceContext(unref(orderId)),
    enabled: () =>
      Boolean(unref(orderId)) && (enabled !== undefined ? unref(enabled) : true),
    retry: false,
  });

  const upload = useMutation({
    mutationFn: (file: File) => uploadTechnicianInvoicePdf(unref(orderId), file),
    onSuccess: (nextContext) => {
      const id = unref(orderId);
      queryClient.setQueryData(['order-technician-invoice', id], nextContext);
      invalidateOrderMeta(id);
    },
  });

  const validate = useMutation({
    mutationFn: (input: ValidateTechnicianInvoice) =>
      validateTechnicianInvoice(unref(orderId), input),
    onSuccess: (nextContext) => {
      const id = unref(orderId);
      queryClient.setQueryData(['order-technician-invoice', id], nextContext);
      invalidateOrderMeta(id);
    },
  });

  const verifySat = useMutation({
    mutationFn: () => verifyTechnicianInvoiceSat(unref(orderId)),
    onSuccess: (nextContext) => {
      const id = unref(orderId);
      queryClient.setQueryData(['order-technician-invoice', id], nextContext);
      queryClient.invalidateQueries({ queryKey: ['order-audit', id] });
    },
  });

  const send = useMutation({
    mutationFn: () => sendTechnicianInvoiceEmail(unref(orderId)),
    onSuccess: () => {
      const id = unref(orderId);
      queryClient.invalidateQueries({ queryKey: ['order-technician-invoice', id] });
      invalidateOrderMeta(id);
    },
  });

  const uploadPaymentReceipt = useMutation({
    mutationFn: (payload: { file: File; notes?: string | null }) =>
      uploadTechnicianInvoicePaymentReceipt(unref(orderId), payload.file, payload.notes),
    onSuccess: (nextContext) => {
      const id = unref(orderId);
      queryClient.setQueryData(['order-technician-invoice', id], nextContext);
      invalidateOrderMeta(id);
    },
  });

  return {
    contextQuery,
    upload,
    validate,
    verifySat,
    send,
    uploadPaymentReceipt,
  };
}
