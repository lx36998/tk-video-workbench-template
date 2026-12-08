---
name: auth-guide
description: "Use when implementing or debugging Miaoda authentication and authorization: platform sign-in, login-required or public/anonymous APIs, authentication guard flows, 401 or login redirects, independent business accounts and credential transport; deciding whether backend/admin features need RBAC, reading current-user or effective-requester roles, filtering data by role, static/dynamic RBAC and permission points, designing/enabling/upgrading permission or role services, role/member management or role-panel workflows, and 403 diagnosis."
steering: true
steering-topic: auth_guide
match-template-name: nestjs-react-fullstack
---

# 认证与授权指南

认证确认请求身份，授权判断该身份的操作和数据范围。先按访问政策确定身份来源，再实施对应认证、授权与错误处理。平台身份和独立业务账号可同时存在，分别满足各自政策。

## 身份与凭据合同

- **平台身份**：由网关注入 `req.userContext`，登录门槛使用 `@NeedLogin()`；字段、当前用户资料与妙搭/飞书 ID 转换读 [user-identity](../user-identity/SKILL.md)。Dataloom SDK 登录、登出与用户信息操作读当前环境的 `client-builtins-user-service`。
- **业务身份**：用户明确要求独立账号时，服务端验证账号密码并签发业务 JWT；保留已有账号体系，认证后的用户另存（如 `req.appUser`），业务用户或角色不得覆盖平台 `userId`、`roles`、`req.userContext`。同名角色不表示同一权限。
- **应用入站预览请求**：代理复制请求头后写入平台附加头；VeFaaS、Aliyun、ACS 占用/复写 `Authorization`，TAE 过滤它。应用自有 JWT 使用 `X-App-Auth-Token: Bearer <业务JWT>`，Guard/中间件读取 Node 规范化后的 `x-app-auth-token`；所有写入、转发、提取方保持头名与 Bearer 格式一致，不能用应用密钥验证底座凭据。
- **业务 Cookie**：代理重建 Cookie 并过滤部分运行时 Cookie，并非全删业务 Cookie。沿实际入口核验已有 Cookie；可用路径保留。`Authorization` 已被覆盖且业务 Cookie 未证可用时，同步采用业务专用头；标准头存在不能阻止读取该头。
- **外部 API**：`Authorization: Bearer …`、Basic 等按对方协议发送；通用拦截器只能把业务 JWT 送往应用后端，不能泄漏给外部域名。

## 平台认证与匿名访问

`PlatformModule.forRoot()` 自动注册 `AuthNPaasModule` 和全局 `AuthNPaasGuard`，无需单独导入、实例化或重复绑定。Guard 为 opt-in：未标 `@NeedLogin()` 的接口放行匿名请求，依赖 `req.userContext.userId` 的逻辑须先判空。

```text
Gateway 注入 x-larkgw-suda-webuser
  → UserContextMiddleware 解析 req.userContext
  → @NeedLogin() 且无 userId：x-login-url + 401；其余放行
```

`@NeedLogin()` 可标 Controller 或方法。`@Public()` 虽仍 export，但两种平台 Guard 都不读取 `IS_PUBLIC_KEY`，它是 no-op；公开接口无需该装饰器，取消登录门槛应检查 Controller/父级的 `@NeedLogin()` 及自定义 Guard。

```typescript
import { Controller, Get } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';

@Controller('api')
export class ApiController {
  @Get('public-data')
  getPublicData() { return '公开数据'; }

  @Get('private-data')
  @NeedLogin()
  getPrivateData() { return '私密数据'; }
}
```

- 允许未登录写入数据库时，接口访问门槛与目标表 RLS（数据库行级权限）都须允许该操作：配置 `FOR INSERT TO anon WITH CHECK (true)` 或等价 policy，并验证未登录 POST。anon SELECT / authenticated INSERT 不能替代它；要求用户或管理员身份时用 `@NeedLogin()`。
- 写入成功但 `INSERT ... RETURNING` / 回查报 `42501`，核同一运行时身份的 SELECT/RLS。默认使用 non-RETURNING + 写入前生成的回执；确需读回只补最小 SELECT/RLS，不能开放匿名全表 SELECT。
- 自建 Guard 的路径判断须覆盖 `CLIENT_BASE_PATH` 前缀后的完整 `/api/` 路径段；去前缀时归一化尾斜杠并保留剩余路径前导 `/`。

## 独立业务账号

将业务请求接入当前工程的统一应用请求层、真实账号 Service 和 JWT 模块；接口路径及 `axiosForBackend` 配置按当前工程，生成 API 文件按工程机制重新生成。平台 SDK 请求层不承担业务账号验证。

Guard 解析 Bearer 后校验签名、有效期、签发配置（算法、issuer/audience 等若已配置）和业务用户存在/禁用状态；不能只 decode 后信任，也不能因换头移除 Guard 或放宽权限。以下示例展示传输与认证边界，沿用实际签发/验签配置。

<!-- example: app-auth-client -->
```typescript
export function getMyAppProfile(appToken: string) {
  return axiosForBackend({
    method: 'GET',
    url: '/api/account/me',
    headers: { 'X-App-Auth-Token': `Bearer ${appToken}` },
  });
}
```

<!-- example: app-auth-guard -->
```typescript
import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

interface AppUser { id: string; disabled: boolean }
// 注入已有的业务用户 Service；不要另外创建账号数据或硬编码用户。
abstract class BusinessUsers {
  abstract findById(id: string): Promise<AppUser | null>;
}

@Injectable()
export class AppAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly users: BusinessUsers,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { appUser?: AppUser }>();
    const credential = req.headers['x-app-auth-token'];
    const match = typeof credential === 'string' ? /^Bearer ([^\s]+)$/i.exec(credential) : null;
    if (!match) throw new UnauthorizedException();
    const token = match[1];
    let payload: { sub: string };
    try {
      // verifyAsync 会验签并拒绝过期 token；沿用当前 JWT 模块的验证配置。
      payload = await this.jwtService.verifyAsync<{ sub: string }>(token);
    } catch {
      throw new UnauthorizedException();
    }
    if (typeof payload.sub !== 'string' || !payload.sub) throw new UnauthorizedException();
    // 数据库/Service 异常保留真实错误，不转成业务未登录 401。
    const user = await this.users.findById(payload.sub);
    if (!user || user.disabled) throw new UnauthorizedException();
    req.appUser = user; // 业务身份独立保存，保留 req.userContext 平台身份。
    return true;
  }
}
```

只给需要业务登录的 handler 绑定这个应用 Guard；业务登录/注册入口需能在业务未登录时访问。`@NeedLogin()` 检查平台登录，不替代 AppAuthGuard；需要两种身份的接口分别校验，两份身份都满足才继续。业务角色授权使用验签后的 `req.appUser` 和服务端业务角色来源，不信任前端上报的角色。

## 平台与业务授权

业务身份通过认证后，由服务端从已有业务角色/权限来源校验操作及数据范围；前端角色只用于展示。自建权限体系允许业务用户/角色表，但与平台授权分开。`@CanRole`、`@Can`、`useAuth()`、`AuthorizationSDK` 消费平台真实角色；动态 `authz_permissions` / `authz_role_permissions` 存权限点及其平台角色映射，不替代平台角色目录。

### 当前用户角色与应用角色目录

- 当前用户角色或按角色过滤直接读 `req.userContext.roles`；不要新增当前用户角色 SDK、注入 `PermissionService`、复制内部权限接口或从角色目录回源。
- `roles === undefined` 是上下文缺失，依赖角色的操作须拒绝或报错；`[]` 是明确无角色。不要用 `if (!roles)` / `roles || []` 混淆它们。Controller 校验后显式传 Service；无登录用户的 trigger/系统任务使用独立授权模型。
- `AuthorizationSDK.roles.list()` 返回顶层 `ForceRoleDTO[]` 应用角色目录，直接遍历，无 `.data`；不查询当前/目标用户角色。`userID` 为妙搭/Force 十进制 I64 请求身份，须保持 string，非目标筛选条件或飞书 `user_id`/`open_id`，前端不传。

```typescript
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';

function getCurrentUserRoles(req: Request): string[] {
  const roles = req.userContext.roles;
  if (roles === undefined) throw new ForbiddenException('当前请求缺少用户角色上下文');
  return roles;
}
```

### 权限模式

先核已有访问政策与用户要求；后台功能名称本身不授权创建角色或启用 RBAC。角色范围不明时澄清，可继续不依赖新角色的功能，但不能将未鉴权 API 宣称为安全。

| 需求 | 模式与实施 |
| --- | --- |
| 给已有功能按角色控制操作/可见性 | 静态 `@CanRole` / `<CanRole>` |
| 应用内管理角色成员/角色管理页面 | 静态鉴权 + 运行态角色管理，先 DESIGN |
| 开启权限/角色服务、设计权限体系、规划角色或升级模式 | 按当前环境入口 DESIGN，用户确认后实施；已有确认方案复用 |
| 运行时动态配置角色权限、权限点位或升级到动态模式 | 直接使用 `@Can` / `<Can>`，先 DESIGN，逐步读取 [动态权限规格](references/dynamic-permission-guide.md) |

动态模式所有平台角色鉴权（含管理 API）统一使用 `@Can`/`<Can>`，不混用 CanRole，也不先静态后升级。逐行对照功能权限表，将每个点位落实到后端 API 和前端入口。动态 resolver 通过 `PlatformModule.forRoot({ authz })` 注册，不单独注册 `AuthZPaasModule`。

### 静态角色鉴权

- 先按下节查询真实平台角色标识；获授权且必要时创建并回读。示例 `admin`/`reviewer` 不是已存在角色。
- 前端从 `@lark-apaas/client-toolkit/auth` 导入，统一用 `useAuth()`，已移除的 `useAuthAbility`/`useCanRole` 不可用。加载期 `ability.can()` 返回 false，必须处理 `isLoading`；`CanRole` 内置加载保护，fallback 仅供 Skeleton/Spinner，不传 `<Navigate>`。
- 路由使用 `ProtectedRoute` + `useAuth`，不把 `CanRole` 当路由守卫；创建角色后仍须编写前后端鉴权代码。

```tsx
import { CanRole, useAuth, ROLE_SUBJECT } from '@lark-apaas/client-toolkit/auth';

<CanRole roles={['<平台实际角色标识>']} fallback={<MenuSkeleton />}>
  <NavLink to="/admin">后台管理</NavLink>
</CanRole>

const ProtectedRoute: React.FC<{ children: React.ReactNode; requiredRoles: string[] }> = ({ children, requiredRoles }) => {
  const { ability, isLoading } = useAuth();
  if (isLoading) return <Loading />;
  const hasPermission = requiredRoles.some(role => ability.can(role, ROLE_SUBJECT));
  return hasPermission ? <>{children}</> : <Navigate to="/unauthorized" replace />;
};
```

```typescript
import { Controller, Get } from '@nestjs/common';
import { CanRole } from '@lark-apaas/fullstack-nestjs-core';

@Controller('resources')
export class ResourcesController {
  @Get()
  @CanRole(['<平台实际角色标识>'])
  list() { return []; }
}
```

`CanRole` 是 `MethodDecorator`，仅标 handler 方法，多个受限 handler 分别标注；多角色数组为 OR。`PlatformModule.forRoot()` 已通过 `APP_GUARD` 注册全局 `AuthZPaasGuard`，不要重复注册或导入未声明的传递依赖。

### 平台角色与 SQL 操作入口

**普通本地工程**：从 `.spark/meta.json` 读取真实 app_id，技能位置以工程 `.agents/skills/` 为准。执行 `lark-cli apps +role-list --app-id <app_id> --as user --format json`，逐个 `+role-get --role-id <role_id>` 核验；创建可指定 `--role-id`，使用响应 role_id 并回读。角色/成员走 `+role-*` / `+role-member-*`，请求者匹配走 `+role-match-list --user-id <open_id>`，参数以当前 lark-apps 与 `--help` 为准；本地不模拟角色，不因排查自动创建角色或加成员。DESIGN 基于现有代码与真实平台角色产出结构化方案。

动态 SQL 按 DDL、权限点 seed、角色映射 seed、SELECT 顺序用 `+db-execute` 分步等待成功；文件为工程内相对路径，多环境明确 dev/online，未启用多环境不强行传 dev。先 dry-run，获真实写入确认后 yes；不自动包事务，需原子性时 SQL 明确事务。真实 DDL 后核生成/同步 schema，不手改冒充落库。

```bash
lark-cli apps +db-execute --app-id <app_id> --file ./path/to/step.sql --dry-run --as user --format json
# 用户确认真实写入后：
lark-cli apps +db-execute --app-id <app_id> --file ./path/to/step.sql --yes --as user --format json
```

**妙搭沙箱**：读取当前权限管理 skill 的操作命令。代码与动态映射引用真实 bizID；先查，获授权创建时固定标识并回读。DESIGN 使用 `rbac_role_manager` 的 DESIGN action；[动态规格](references/dynamic-permission-guide.md) Step 1.1 使用 `ddl_sql`（`PERM_CREATE_TABLE`），1.2/1.3 分步 `PERM_SEED`，真实 DDL 后核 `database/schema.ts` 再 seed，最后查询两表和映射。确需角色模拟时按“角色模拟决策与收尾”执行；MOCK 仅用于开发态临时验证，不代表线上授权。

收尾用当前 package.json 的 typecheck/test/build 并核 router/bootstrap 接线；只预演时说明资源未改变。纯平台角色/成员操作转当前环境 lark-apps。必要时只在对话给 `[角色面板](BaseURL?openPanel=auth)` 或 `[角色面板](?openPanel=auth)`，不写入应用代码。

### 角色模拟决策与收尾

测试鉴权优先用已有的受控 E2E identity。确需直接 `MOCK` 时：

1. 明确目标是当前 app/tenant 和当前 KContext 身份；覆盖跨请求持续，同一身份的后续请求和并发预览都会受影响，并可能改变真实用户的预览授权。
2. 发出 `MOCK` 前，必须先确认该身份是否正被真实用户或并行预览、测试、Agent 使用。未确认时不得调用；须先协调避开同一身份的并行使用，或改用授权隔离身份。
3. 执行方案必须包含 `finally`：对同一 app/tenant/user 调用独立清理 action 并回读，只有 Mock 覆盖为空才算完成。清理失败或仍有残留时，报告未清理并停止；禁止用任何 `MOCK`（包括 `app_admin`）兜底。若其它上下文把 `MOCK app_admin` 称为恢复，以本段为准：它只是新的覆盖。清理不能证明具体真实角色。
4. 发现或清理当前 Mock 只能证明当前覆盖状态；没有同一历史请求的时间、路径和身份关联，不得断言它造成某次过去的 403，也不得断言具体拒绝生产者。


### 运行态角色管理

前提是已开启角色服务。通过 NestJS 注入 `AuthorizationSDK`，不手动实例化、封装 HTTP 或操作平台角色数据库。先按 SDK 出入参定义 DTO/API Path/方式，再写 Controller 和前端，管理页按规格实施。

| 内容 | 按需读取 |
| --- | --- |
| Controller、DTO、Shared 类型、模块接线 | [Controller 规格](references/runtime-role-controller-spec.md) |
| 管理页布局、交互、组件与验收 | [管理页面规格](references/management-page-spec.md) |
| SDK 完整签名及成员类型 | [SDK 类型](references/sdk-types.md) |
| SDK 角色、成员与搜索调用 | [SDK 示例](references/sdk-examples.md) |

成员按 `MemberMutationData` 类型分组传递；`allEmployees`/`public` 只读，包含企业全员或互联网公开的角色不可删除。

## 访问拒绝与错误处理

1. **请求与身份**：核目的地、实际 handler、运行入口及访问政策；平台 userContext 与业务身份分别确认，账号接口须真正验证账号密码，不以 toast 或平台登录推导业务认证。
2. **传输与认证**：对齐客户端/拦截器、代理、Guard/中间件的凭据写入与提取，定位首个拒绝点；业务凭据仍须验签、过期及用户校验。平台登录核 `@NeedLogin()`、Cookie/credentials、网关注入、`x-login-url` 与 `req.userContext.loginUrl`，跳转错误核当前入口网关配置。
3. **授权**：按已验证身份核角色与操作/数据权限；平台对齐 handler 方法元数据、真实角色及动态 action/subject 映射，业务核自己的权限来源。403 不能直接归因为 JWT 传输冲突。访问受限接口返回 200 时，先核身份、policy、PlatformModule 和已装全局守卫，不能据一次 200 重复加 `APP_GUARD`；身份无法核实时保留未知。
4. **客户端语义**：按实际 axios `validateStatus`/拦截器识别 401/403 的 resolve/reject 分支，在统一请求层归一化，业务组件消费结构化错误，不靠错误字符串猜测。平台 401 沿 x-login-url/平台登录，业务 401 沿业务登录；业务凭据有效但权限不足的 403 不清 token 冒充未登录。
5. **验证**：覆盖正常登录、刷新/受限请求，以及无凭据、坏签名、过期、用户禁用和无权限的拒绝分支；核平台登录/角色、匿名和 RLS、第三方协议。各运行入口独立取证；开发 mock、dry-run 或一个入口成功均不能证明其它入口已生效。

请求器 resolve 403 时，在统一 API 层检查并转换；reject 时从结构化错误读取 HTTP status、保留 cause 后转换：

```typescript
const response = await axiosForBackend(config);
if (response.status === 403) throw new Error('无操作权限，请联系管理员分配角色');
```
