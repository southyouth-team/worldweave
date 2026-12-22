import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RolesGuard } from '../auth/roles.guard';
import { ROLES_KEY } from '../auth/roles.decorator';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { SceneAssistantController } from './scene-assistant.controller';

function createContext(request: Record<string, any>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

describe('SceneAssistantController 权限与分派', () => {
  it('仅管理员可调用：控制器受 SessionAuthGuard + RolesGuard 保护并声明 admin 角色', () => {
    expect(Reflect.getMetadata(PATH_METADATA, SceneAssistantController)).toBe('admin/scene-assistant');
    const guards = Reflect.getMetadata(GUARDS_METADATA, SceneAssistantController);
    expect(guards).toEqual([SessionAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, SceneAssistantController)).toEqual(['admin']);
    expect(Reflect.getMetadata(ROLES_KEY, SceneAssistantController.prototype.createPlan)).toBeUndefined();
  });

  it('未登录请求被 SessionAuthGuard 以 401 拒绝，普通成员被 RolesGuard 以 403 拒绝', async () => {
    const sessions = { resolve: jest.fn(async () => null) } as any;
    const sessionGuard = new SessionAuthGuard(sessions);
    const anonymousRequest = { headers: {}, cookies: {} };
    await expect(sessionGuard.canActivate(createContext(anonymousRequest))).rejects.toBeInstanceOf(UnauthorizedException);

    const reflector = { getAllAndOverride: jest.fn(() => ['admin']) } as any;
    const rolesGuard = new RolesGuard(reflector);
    expect(() => rolesGuard.canActivate(createContext({ user: { id: 'member-1', role: 'member' } })))
      .toThrow(ForbiddenException);
    await expect(async () => {
      const resolved = { user: { id: 'member-1', role: 'member' }, sessionId: 's1' };
      sessions.resolve.mockResolvedValue(resolved);
      const request: Record<string, any> = { headers: { cookie: 'ncgxy_session=token' }, cookies: {} };
      await sessionGuard.canActivate(createContext(request));
      rolesGuard.canActivate(createContext(request));
    }).rejects.toBeInstanceOf(ForbiddenException);

    expect(rolesGuard.canActivate(createContext({ user: { id: 'admin-1', role: 'admin' } }))).toBe(true);
  });

  it('控制器把管理员用户 ID 传给服务并返回计划/执行结果', async () => {
    const service = {
      createPlan: jest.fn(async () => ({ reply: 'ok', operations: [] })),
      executeOperation: jest.fn(async () => ({ assetId: 'sma_x' })),
    };
    const controller = new SceneAssistantController(service as never);
    const request = { user: { id: 'admin-user-1' } } as any;
    const plan = await controller.createPlan(request, { message: '加围墙' });
    expect(service.createPlan).toHaveBeenCalledWith({ message: '加围墙' }, 'admin-user-1');
    expect(plan).toEqual({ reply: 'ok', operations: [] });
    const executed = await controller.executeOperation(request, { action: 'create_asset', params: {} });
    expect(service.executeOperation).toHaveBeenCalledWith({ action: 'create_asset', params: {} }, 'admin-user-1');
    expect(executed).toEqual({ assetId: 'sma_x' });
  });
});
