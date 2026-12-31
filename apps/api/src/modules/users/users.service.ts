import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { Role } from '../../auth/capabilities.js';
import { assertPasswordPolicy, hashPassword } from '../../auth/password.js';
import { AppError } from '../../shared/errors.js';

const publicUserSelect = {
  active: true,
  createdAt: true,
  email: true,
  id: true,
  name: true,
  role: true,
  technicianId: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export class UsersService {
  public constructor(
    private readonly prisma: PrismaClient,
    private readonly minimumPasswordLength: number,
  ) {}

  public list() {
    return this.prisma.user.findMany({ orderBy: { name: 'asc' }, select: publicUserSelect });
  }

  public async create(
    actorUserId: string,
    input: {
      email: string;
      name: string;
      password: string;
      role: Role;
      technicianId?: string | null;
    },
  ) {
    this.checkPassword(input.password);
    const passwordHash = await hashPassword(input.password);
    return this.prisma.$transaction(async (transaction) => {
      if (input.technicianId) {
        await this.assertValidTechnicianLink(transaction, input.role, input.technicianId, null);
      }
      const user = await transaction.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash,
          role: input.role,
          technicianId: input.technicianId ?? null,
        },
        select: publicUserSelect,
      });
      await transaction.auditLog.create({
        data: {
          action: 'USER_CREATED',
          actorUserId,
          after: user,
          entityId: user.id,
          entityType: 'User',
        },
      });
      return user;
    });
  }

  public async update(
    actorUserId: string,
    id: string,
    input: Partial<{
      active: boolean;
      email: string;
      name: string;
      password: string;
      role: Role;
      technicianId: string | null;
    }>,
  ) {
    const existing = await this.prisma.user.findUnique({ select: publicUserSelect, where: { id } });
    if (existing === null) throw new AppError(404, 'USER_NOT_FOUND', 'The user was not found.');
    const passwordHash =
      input.password === undefined
        ? undefined
        : (this.checkPassword(input.password), await hashPassword(input.password));

    return this.prisma.$transaction(
      async (transaction) => {
        const isRemovingAdminAccess =
          existing.role === 'ADMIN' &&
          existing.active &&
          (input.active === false || (input.role !== undefined && input.role !== 'ADMIN'));
        if (isRemovingAdminAccess && actorUserId === id) {
          throw new AppError(
            400,
            'ADMIN_SELF_LOCKOUT',
            'An administrator cannot deactivate or demote their own account.',
          );
        }
        if (isRemovingAdminAccess) {
          const activeAdmins = await transaction.user.count({
            where: { active: true, role: 'ADMIN' },
          });
          if (activeAdmins <= 1) {
            throw new AppError(
              400,
              'LAST_ACTIVE_ADMIN',
              'The last active administrator cannot be deactivated or demoted.',
            );
          }
        }
        if (transaction.sharedTechnicianAccess) {
          const shared = await transaction.sharedTechnicianAccess.findUnique({
            where: { id: 1 },
          });
          if (shared?.userId === id) {
            if (
              (input.role !== undefined && input.role !== existing.role) ||
              (input.technicianId !== undefined && input.technicianId !== null)
            ) {
              throw new AppError(
                400,
                'INVALID_SHARED_TECHNICIAN_ACCOUNT',
                'No se puede cambiar el rol o asignar técnico individual a la cuenta técnica compartida designada.',
              );
            }
            if (input.active === false && existing.active) {
              await transaction.sharedTechnicianAccess.update({
                where: { id: 1 },
                data: { orderId: null, revision: { increment: 1 } },
              });
            }
          }
        }

        const effectiveRole = input.role ?? existing.role;
        const effectiveTechnicianId =
          effectiveRole !== 'TECHNICIAN' && input.technicianId === undefined
            ? null
            : input.technicianId !== undefined
              ? input.technicianId
              : existing.technicianId;
        if (effectiveTechnicianId !== null && effectiveTechnicianId !== undefined) {
          await this.assertValidTechnicianLink(transaction, effectiveRole, effectiveTechnicianId, id);
        }

        const user = await transaction.user.update({
          data: {
            ...(input.active === undefined ? {} : { active: input.active }),
            ...(input.email === undefined ? {} : { email: input.email }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(passwordHash === undefined ? {} : { passwordHash }),
            ...(input.role === undefined ? {} : { role: input.role }),
            ...(effectiveTechnicianId === existing.technicianId
              ? {}
              : { technicianId: effectiveTechnicianId }),
          },
          select: publicUserSelect,
          where: { id },
        });
        if (!user.active) {
          await transaction.refreshSession.updateMany({
            data: { revokedAt: new Date() },
            where: { userId: id, revokedAt: null },
          });
        }
        await transaction.auditLog.create({
          data: {
            action: 'USER_UPDATED',
            actorUserId,
            after: user,
            before: existing,
            entityId: id,
            entityType: 'User',
          },
        });
        return user;
      },
      { isolationLevel: 'Serializable' },
    );
  }

  private async assertValidTechnicianLink(
    transaction: Pick<Prisma.TransactionClient, 'technician' | 'user'>,
    role: Role,
    technicianId: string,
    excludeUserId: string | null,
  ): Promise<void> {
    if (role !== 'TECHNICIAN') {
      throw new AppError(
        400,
        'INVALID_USER_TECHNICIAN_LINK',
        'Solo las cuentas con rol técnico pueden vincularse a un técnico.',
      );
    }
    if (transaction.technician?.findUnique) {
      const technician = await transaction.technician.findUnique({
        where: { id: technicianId },
        select: { id: true },
      });
      if (!technician) {
        throw new AppError(404, 'TECHNICIAN_NOT_FOUND', 'El técnico seleccionado no existe.');
      }
    }
    if (transaction.user?.findFirst) {
      const existingLink = await transaction.user.findFirst({
        where: {
          technicianId,
          ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
        },
        select: { id: true },
      });
      if (existingLink) {
        throw new AppError(
          409,
          'TECHNICIAN_ALREADY_LINKED',
          'Este técnico ya tiene una cuenta vinculada.',
        );
      }
    }
  }

  private checkPassword(password: string): void {
    try {
      assertPasswordPolicy(password, { minimumLength: this.minimumPasswordLength });
    } catch {
      throw new AppError(
        400,
        'PASSWORD_POLICY_VIOLATION',
        `Password must contain at least ${this.minimumPasswordLength} characters.`,
      );
    }
  }
}
