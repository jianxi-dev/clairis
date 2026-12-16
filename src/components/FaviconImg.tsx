/**
 * 站点图标位图（BR-18）：有 favicon 显示 img，失败/未到/无 URL 回落图标。
 * 内部调用 useFavicon（模块级缓存，多消费点共享同一请求）。
 */
import { useFavicon } from "../lib/favicon";
import type { IconName, IconSize } from "../ui/icons";
import Icon from "./Icon";

interface FaviconImgProps {
  url: string | null | undefined;
  fallback: IconName;
  size?: IconSize;
  className?: string;
}

export default function FaviconImg({
  url,
  fallback,
  size = 14,
  className,
}: FaviconImgProps) {
  const dataUrl = useFavicon(url);
  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        width={size}
        height={size}
        alt=""
        className={`rounded-sm shrink-0 ${className ?? ""}`}
      />
    );
  }
  return <Icon name={fallback} size={size} className={className} />;
}
