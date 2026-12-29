/**
 * 设置页 → 插件实例的授权动作桥。
 *
 * 设置面板的 schema 是模块级函数，拿不到插件实例；在线激活（首次激活联网、
 * 失败回退、策略 / 公告）要读写插件设置与定时器，所以由 main.ts 在 onload
 * 注册一份桥。没注册（单测只测 schema / entitlement）时调用方退回模块级旧实现。
 */
export interface LicenseActions {
  activate(code: string): Promise<{ ok: boolean; message: string; revoked?: boolean }>;
  clear(): Promise<boolean>;
  recheck(): Promise<'hit' | 'clear' | 'expired' | 'unknown' | 'skipped'>;
}

let actions: LicenseActions | null = null;

export function setLicenseActions(a: LicenseActions | null): void {
  actions = a;
}

export function getLicenseActions(): LicenseActions | null {
  return actions;
}
