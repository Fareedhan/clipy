import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import {
  getTalkSettings,
  setTalkSettings,
  TALK_KEY_CHANGED,
  type TalkPaste,
  type TalkSettingsDto,
} from "../../lib/bridge";
import { InlineSelect, SectionTitle, SettingRow } from "./ui";

const PASTES: TalkPaste[] = ["words_and_path", "path", "words"];

/**
 * Talk to your agent: what is pasted when a take ends, and warnings for the
 * chosen key. The key itself is set under Shortcuts. Rendered only where the
 * app supports it (macOS for now).
 */
export function TalkSettings() {
  const t = useTranslations("desktop.settings.talk");
  const [settings, setSettings] = useState<TalkSettingsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    getTalkSettings()
      .then(setSettings)
      .catch((err) => setError(String(err)));
  }, []);
  useEffect(refresh, [refresh]);
  // The Fn setting can change in System Settings while this is open, and the
  // key itself changes under Shortcuts.
  useEffect(() => {
    window.addEventListener("focus", refresh);
    window.addEventListener(TALK_KEY_CHANGED, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(TALK_KEY_CHANGED, refresh);
    };
  }, [refresh]);

  const savePaste = useCallback(
    async (paste: TalkPaste) => {
      setError(null);
      try {
        await setTalkSettings({ paste });
        refresh();
      } catch (err) {
        setError(String(err));
      }
    },
    [refresh],
  );

  if (!settings?.supported) return null;
  const fnClash = settings.key === "fn" && settings.fnUsage !== "nothing";

  return (
    <>
      <SectionTitle>{t("title")}</SectionTitle>
      <p className="px-5 pb-1 text-[12px] leading-snug text-ink-secondary">{t("intro")}</p>
      {fnClash && <p className="px-5 pt-2 text-[12px] leading-snug text-flash-600">{t("fnClash")}</p>}
      {settings.key === "control" && (
        <p className="px-5 pt-2 text-[12px] leading-snug text-ink-secondary">{t("controlHint")}</p>
      )}
      <SettingRow
        title={t("paste.title")}
        subtitle={t(`paste.hints.${settings.paste}`)}
        disabled={settings.key === "off"}
        trailing={
          <InlineSelect<TalkPaste>
            value={settings.paste}
            ariaLabel={t("paste.title")}
            items={PASTES.map((paste) => ({ value: paste, label: t(`paste.options.${paste}`) }))}
            onChange={(paste) => void savePaste(paste)}
          />
        }
      />
      {error && <p className="px-5 pt-2 text-[12px] text-flash-600">{error}</p>}
    </>
  );
}
