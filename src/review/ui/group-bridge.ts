/* 点一下复制群号（与 reader 关于条同口径） */
import { notice } from '../../core/notice';
import { t } from '../../i18n/strings';
import { currentQqGroupNumber } from './bzr-data';

/**
 * 复制群号。公告 `qq-group:<群号>` 链接带的是具体群号，传 number 优先用它；
 * 没传则沿用线上当前群号。复制成功 / 失败提示路径不变。
 */
export async function copyReviewGroupId(number?: string): Promise<void> {
  const id = number && /^\d{5,12}$/.test(number.trim()) ? number.trim() : currentQqGroupNumber();
  try {
    await navigator.clipboard.writeText(id);
    notice(t('about.groupCopied', { id }), 'success');
  } catch {
    notice(t('about.groupCopyFailed', { id }), 'error');
  }
}
