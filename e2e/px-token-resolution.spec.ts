import { test, expect } from "@playwright/test";

// px-literals-governance-v1 / 票 #1824：证明 --space-4 / --space-8 / --radius-4
// 在真实样式层解析为 4px / 8px，且 var() 引用计算值等于替换前字面量。
test("间距与圆角 token 解析为字面量值", async ({ page }) => {
  await page.goto("/");

  const result = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "display:flex; padding: var(--space-4); gap: var(--space-8); margin: var(--space-8); border-radius: var(--radius-4);";
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const root = getComputedStyle(document.documentElement);
    const out = {
      space4: root.getPropertyValue("--space-4").trim(),
      space8: root.getPropertyValue("--space-8").trim(),
      paddingTop: cs.paddingTop,
      rowGap: cs.rowGap,
      marginTop: cs.marginTop,
      borderTopLeftRadius: cs.borderTopLeftRadius,
    };
    probe.remove();
    return out;
  });

  expect(result.space4).toBe("4px");
  expect(result.space8).toBe("8px");
  expect(result.paddingTop).toBe("4px");
  expect(result.rowGap).toBe("8px");
  expect(result.marginTop).toBe("8px");
  expect(result.borderTopLeftRadius).toBe("4px");
});
