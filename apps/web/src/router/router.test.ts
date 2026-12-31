import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from './index.js';
import { useSessionStore } from '@/stores/session.js';

describe('router navigation guards', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    const session = useSessionStore();
    session.clearSession();
    // mock initialize to not call api.get / refreshSession
    vi.spyOn(session, 'initialize').mockImplementation(async () => {
      session.initialized = true;
    });
  });

  it('redirects unauthenticated users to login', async () => {
    await router.push('/orders');
    expect(router.currentRoute.value.name).toBe('login');
  });

  it('redirects shared technician from / to /work-order', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Shared Tech',
      email: 'shared@example.com',
      role: 'TECHNICIAN',
      orderAccessMode: 'SHARED',
      active: true,
      technicianId: null,
    });

    await router.push('/');
    expect(router.currentRoute.value.name).toBe('work-order');
  });

  it('blocks shared technician from accessing administrative routes and redirects to /work-order', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Shared Tech',
      email: 'shared@example.com',
      role: 'TECHNICIAN',
      orderAccessMode: 'SHARED',
      active: true,
      technicianId: null,
    });

    await router.push('/orders');
    expect(router.currentRoute.value.name).toBe('work-order');

    await router.push('/sync');
    expect(router.currentRoute.value.name).toBe('work-order');

    await router.push('/technicians');
    expect(router.currentRoute.value.name).toBe('work-order');

    await router.push('/admin/users');
    expect(router.currentRoute.value.name).toBe('work-order');

    await router.push('/admin/clients');
    expect(router.currentRoute.value.name).toBe('work-order');
  });

  it('allows shared technician to access /work-order and /orders/:id/execute', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Shared Tech',
      email: 'shared@example.com',
      role: 'TECHNICIAN',
      orderAccessMode: 'SHARED',
      active: true,
      technicianId: null,
    });

    await router.push('/work-order');
    expect(router.currentRoute.value.name).toBe('work-order');

    await router.push('/orders/00000000-0000-4000-8000-000000000010/execute');
    expect(router.currentRoute.value.name).toBe('order-execution');
  });

  it('redirects non-shared user from /work-order to /', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Admin User',
      email: 'admin@example.com',
      role: 'ADMIN',
      orderAccessMode: 'INDIVIDUAL',
      active: true,
      technicianId: null,
    });

    await router.push('/work-order');
    expect(router.currentRoute.value.name).toBe('home');

    await router.push('/admin/clients');
    expect(router.currentRoute.value.name).toBe('admin-clients');
  });

  it('restricts an individual technician strictly to /my-invoices', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Technician',
      email: 'tech@example.com',
      role: 'TECHNICIAN',
      orderAccessMode: 'INDIVIDUAL',
      active: true,
      technicianId: '00000000-0000-4000-8000-000000000003',
    });

    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/orders');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/orders/00000000-0000-4000-8000-000000000010/execute');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/work-order');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/admin/users');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/admin/clients');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/billing');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/technical-reports');
    expect(router.currentRoute.value.name).toBe('my-invoices');

    await router.push('/my-invoices');
    expect(router.currentRoute.value.name).toBe('my-invoices');
  });

  it('restricts BILLING role to /billing and /technical-reports and allows ADMIN access', async () => {
    const session = useSessionStore();
    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000004',
      name: 'Billing User',
      email: 'billing@example.com',
      role: 'BILLING',
      orderAccessMode: 'INDIVIDUAL',
      active: true,
      technicianId: null,
    });

    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/orders');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/admin/clients');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/billing');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/technical-reports');
    expect(router.currentRoute.value.name).toBe('technical-reports');

    session.acceptSession('test-token', {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Admin User',
      email: 'admin@example.com',
      role: 'ADMIN',
      orderAccessMode: 'INDIVIDUAL',
      active: true,
      technicianId: null,
    });

    await router.push('/billing');
    expect(router.currentRoute.value.name).toBe('billing');

    await router.push('/technical-reports');
    expect(router.currentRoute.value.name).toBe('technical-reports');
  });
});
