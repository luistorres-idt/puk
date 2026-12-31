import { computed, ref } from 'vue';
import {
  doesTechnicianIssueInvoice,
  type AdminUserListItem,
  type SharedTechnicianAccessConfig,
} from '@puk/contracts';
import {
  getSharedTechnicianAccess,
  updateSharedTechnicianAccount,
} from '@/modules/technical-accounts';
import {
  createUser as createAdminUser,
  listUsers as listAdminUsers,
  updateUser as updateAdminUser,
} from '@/modules/user-management';
import { useMessage } from 'naive-ui';
import { listTechnicians, type Technician } from './api.js';

export const MIN_ACCOUNT_PASSWORD_LENGTH = 8;

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

function generateReadablePassword(length = 10): string {
  const randomBytes = new Uint8Array(length);
  crypto.getRandomValues(randomBytes);
  return Array.from(randomBytes, (byte) => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]).join(
    '',
  );
}

export function useTechnicalAccounts() {
  const message = useMessage();

  const loadingConfig = ref(true);
  const loadingUsers = ref(true);
  const loadingTechnicians = ref(true);
  const savingShared = ref(false);
  const error = ref<string | null>(null);
  const configError = ref<string | null>(null);
  const usersError = ref<string | null>(null);
  const config = ref<SharedTechnicianAccessConfig | null>(null);
  const users = ref<AdminUserListItem[]>([]);
  const technicians = ref<Technician[]>([]);
  const search = ref('');
  const selectedSharedUserId = ref<string | null>(null);

  const showCreateModal = ref(false);
  const creating = ref(false);
  const newName = ref('');
  const newEmail = ref('');
  const newPassword = ref('');
  const newTechnicianId = ref<string | null>(null);
  const createError = ref<string | null>(null);

  const showPasswordModal = ref(false);
  const updatingPassword = ref(false);
  const targetUser = ref<AdminUserListItem | null>(null);
  const newPasswordInput = ref('');
  const passwordError = ref<string | null>(null);

  const showEditModal = ref(false);
  const updatingUser = ref(false);
  const editName = ref('');
  const editEmail = ref('');
  const editTechnicianId = ref<string | null>(null);
  const editError = ref<string | null>(null);

  async function loadConfig(): Promise<void> {
    loadingConfig.value = true;
    configError.value = null;
    try {
      const cfg = await getSharedTechnicianAccess();
      config.value = cfg;
      selectedSharedUserId.value = cfg.userId;
    } catch (err) {
      configError.value =
        err instanceof Error ? err.message : 'No se pudo cargar la cuenta compartida del taller.';
    } finally {
      loadingConfig.value = false;
    }
  }

  async function loadUsers(): Promise<void> {
    loadingUsers.value = true;
    usersError.value = null;
    try {
      users.value = await listAdminUsers();
    } catch (err) {
      usersError.value =
        err instanceof Error ? err.message : 'Error al cargar la información de cuentas técnicas.';
    } finally {
      loadingUsers.value = false;
    }
  }

  async function loadTechnicians(): Promise<void> {
    loadingTechnicians.value = true;
    try {
      technicians.value = await listTechnicians();
    } catch {
      technicians.value = [];
    } finally {
      loadingTechnicians.value = false;
    }
  }

  async function loadData(): Promise<void> {
    error.value = null;
    await Promise.all([loadConfig(), loadUsers(), loadTechnicians()]);
  }

  const techniciansById = computed(() => {
    const map = new Map<string, Technician>();
    for (const tech of technicians.value) {
      map.set(tech.id, tech);
    }
    return map;
  });

  const technicianUsers = computed(() => users.value.filter((user) => user.role === 'TECHNICIAN'));
  const filteredTechnicians = computed(() => {
    const query = search.value.trim().toLowerCase();
    if (!query) return technicianUsers.value;
    return technicianUsers.value.filter((user) => {
      const linked = user.technicianId ? techniciansById.value.get(user.technicianId) : undefined;
      return (
        user.name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query) ||
        (linked?.name.toLowerCase().includes(query) ?? false)
      );
    });
  });

  const sharedCandidates = computed(() =>
    technicianUsers.value.filter((user) => user.active && user.technicianId === null),
  );
  const sharedSelectOptions = computed(() => [
    { label: '— Sin cuenta asignada —', value: '' },
    ...sharedCandidates.value.map((user) => ({
      label: `${user.name} (${user.email})`,
      value: user.id,
    })),
  ]);

  function buildTechnicianOptions(excludeUserId: string | null) {
    const linkedByOtherUser = new Set(
      users.value
        .filter((user) => user.technicianId && user.id !== excludeUserId)
        .map((user) => user.technicianId as string),
    );
    return [
      ...technicians.value.map((tech) => {
        const issuesInvoice = doesTechnicianIssueInvoice(tech.invoice);
        const alreadyLinked = linkedByOtherUser.has(tech.id);
        const keyPart = tech.externalKey ? ` (${tech.externalKey})` : '';
        const invoicePart = issuesInvoice ? 'Factura Sí' : 'Sin factura';
        const linkedPart = alreadyLinked ? ' · ya vinculado' : '';
        return {
          label: `${tech.name}${keyPart} · ${invoicePart}${linkedPart}`,
          value: tech.id,
          disabled: alreadyLinked,
        };
      }),
    ];
  }

  const createTechnicianOptions = computed(() => buildTechnicianOptions(null));
  const editTechnicianOptions = computed(() => buildTechnicianOptions(targetUser.value?.id ?? null));

  function handleSelectNewTechnician(value: string | null): void {
    newTechnicianId.value = value || null;
    if (!value) return;
    const tech = techniciansById.value.get(value);
    if (!tech) return;
    if (!newName.value.trim()) newName.value = tech.name;
    if (!newEmail.value.trim() && tech.email) newEmail.value = tech.email;
  }

  function handleGenerateCreatePassword(): void {
    newPassword.value = generateReadablePassword(10);
  }

  function handleGenerateResetPassword(): void {
    newPasswordInput.value = generateReadablePassword(10);
  }

  async function copyCredentials(email: string, password: string): Promise<void> {
    if (!password) return;
    const text = email.trim() ? `Correo: ${email.trim()}\nContraseña: ${password}` : password;
    try {
      await navigator.clipboard.writeText(text);
      message.success(email.trim() ? 'Credenciales copiadas.' : 'Contraseña copiada.');
    } catch {
      message.warning('No se pudo copiar automáticamente; selecciona y copia el texto.');
    }
  }

  async function handleSaveSharedAccount(): Promise<void> {
    if (!config.value) return;
    savingShared.value = true;
    error.value = null;
    try {
      const targetUserId =
        selectedSharedUserId.value && selectedSharedUserId.value.length > 0
          ? selectedSharedUserId.value
          : null;
      const updated = await updateSharedTechnicianAccount({
        expectedRevision: config.value.revision,
        userId: targetUserId,
      });
      config.value = updated;
      selectedSharedUserId.value = updated.userId;
      message.success('Cuenta técnica compartida actualizada correctamente.');
      await Promise.all([loadConfig(), loadUsers()]);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response
        ?.data?.error?.message;
      error.value = msg || 'Error al guardar la designación de cuenta compartida.';
      await Promise.all([loadConfig(), loadUsers()]);
    } finally {
      savingShared.value = false;
    }
  }

  function openCreateModal(): void {
    newName.value = '';
    newEmail.value = '';
    newPassword.value = '';
    newTechnicianId.value = null;
    createError.value = null;
    showCreateModal.value = true;
  }

  async function handleCreateUser(): Promise<void> {
    const name = newName.value.trim();
    const email = newEmail.value.trim();
    const password = newPassword.value;
    if (!name) {
      createError.value = 'El nombre es obligatorio.';
      return;
    }
    if (!email || !email.includes('@')) {
      createError.value = 'Ingresa un correo electrónico válido.';
      return;
    }
    if (password.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
      createError.value = `La contraseña debe tener al menos ${MIN_ACCOUNT_PASSWORD_LENGTH} caracteres.`;
      return;
    }
    creating.value = true;
    createError.value = null;
    try {
      const created = await createAdminUser({
        email,
        name,
        password,
        role: 'TECHNICIAN',
        technicianId: newTechnicianId.value ?? null,
      });
      message.success(`Cuenta creada para ${created.name}`);
      await loadData();
      showCreateModal.value = false;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response
        ?.data?.error?.message;
      createError.value = msg || 'Error al crear la cuenta técnica.';
    } finally {
      creating.value = false;
    }
  }

  function openPasswordModal(user: AdminUserListItem): void {
    targetUser.value = user;
    newPasswordInput.value = '';
    passwordError.value = null;
    showPasswordModal.value = true;
  }

  async function handleResetPassword(): Promise<void> {
    if (!targetUser.value) return;
    if (newPasswordInput.value.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
      passwordError.value = `La nueva contraseña debe tener al menos ${MIN_ACCOUNT_PASSWORD_LENGTH} caracteres.`;
      return;
    }
    updatingPassword.value = true;
    passwordError.value = null;
    try {
      await updateAdminUser(targetUser.value.id, { password: newPasswordInput.value });
      message.success(`Contraseña actualizada para ${targetUser.value.name}`);
      showPasswordModal.value = false;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response
        ?.data?.error?.message;
      passwordError.value = msg || 'Error al restablecer la contraseña.';
    } finally {
      updatingPassword.value = false;
    }
  }

  function openEditModal(user: AdminUserListItem): void {
    targetUser.value = user;
    editName.value = user.name;
    editEmail.value = user.email;
    editTechnicianId.value = user.technicianId ?? null;
    editError.value = null;
    showEditModal.value = true;
  }

  async function handleUpdateUserData(): Promise<void> {
    if (!targetUser.value) return;
    const name = editName.value.trim();
    const email = editEmail.value.trim();
    if (!name) {
      editError.value = 'El nombre es obligatorio.';
      return;
    }
    if (!email || !email.includes('@')) {
      editError.value = 'Ingresa un correo válido.';
      return;
    }
    updatingUser.value = true;
    editError.value = null;
    try {
      const isShared = targetUser.value.id === config.value?.userId;
      await updateAdminUser(targetUser.value.id, {
        email,
        name,
        ...(isShared ? {} : { technicianId: editTechnicianId.value ?? null }),
      });
      message.success('Datos actualizados.');
      showEditModal.value = false;
      await loadData();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response
        ?.data?.error?.message;
      editError.value = msg || 'Error al actualizar los datos.';
    } finally {
      updatingUser.value = false;
    }
  }

  async function handleToggleActive(user: AdminUserListItem): Promise<void> {
    try {
      await updateAdminUser(user.id, { active: !user.active });
      message.success(`Cuenta ${!user.active ? 'activada' : 'desactivada'}.`);
      await loadData();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response
        ?.data?.error?.message;
      message.error(msg || 'Error al modificar el estado de la cuenta.');
    }
  }

  return {
    config,
    copyCredentials,
    createError,
    createTechnicianOptions,
    creating,
    editEmail,
    editError,
    editName,
    editTechnicianId,
    editTechnicianOptions,
    error,
    configError,
    filteredTechnicians,
    handleCreateUser,
    handleGenerateCreatePassword,
    handleGenerateResetPassword,
    handleResetPassword,
    handleSaveSharedAccount,
    handleSelectNewTechnician,
    handleToggleActive,
    handleUpdateUserData,
    loading: computed(
      () => loadingConfig.value || loadingUsers.value || loadingTechnicians.value,
    ),
    loadingConfig,
    loadingUsers,
    loadData,
    loadConfig,
    loadUsers,
    newEmail,
    newName,
    newPassword,
    newPasswordInput,
    newTechnicianId,
    openCreateModal,
    openEditModal,
    openPasswordModal,
    passwordError,
    savingShared,
    search,
    selectedSharedUserId,
    sharedSelectOptions,
    showCreateModal,
    showEditModal,
    showPasswordModal,
    targetUser,
    techniciansById,
    technicianUsers,
    usersError,
    updatingPassword,
    updatingUser,
    users,
  };
}
