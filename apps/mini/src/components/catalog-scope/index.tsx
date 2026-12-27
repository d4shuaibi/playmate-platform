import { Picker, Text, View } from "@tarojs/components";
import { useMemo, useState } from "react";
import type { MiniProductCategory } from "../../services/products";
import { platformLabel } from "../../utils/catalog-label";
import "./index.scss";
type Scope = { gamePlatform?: string; gameName?: string };
export { platformLabel };
export function matchesScope(item: Scope, scope: Scope) {
  return (
    (!scope.gamePlatform || scope.gamePlatform === item.gamePlatform) &&
    (!scope.gameName || scope.gameName === item.gameName)
  );
}

export function useCatalogScope(cats: MiniProductCategory[], initial?: Scope) {
  const [choice, choose] = useState<Scope>({
    gamePlatform: initial?.gamePlatform,
    gameName: initial?.gameName
  });
  const games = useMemo(
    () => [
      ...new Set(
        cats
          .filter((c) => !choice.gamePlatform || c.gamePlatform === choice.gamePlatform)
          .map((c) => c.gameName)
          .filter(Boolean)
      )
    ],
    [cats, choice.gamePlatform]
  );
  const scope = useMemo(
    () => ({
      gamePlatform: choice.gamePlatform,
      gameName: games.includes(choice.gameName ?? "") ? choice.gameName : undefined
    }),
    [games, choice]
  );
  const categories = useMemo(() => {
    const selected = cats.filter((c) => matchesScope(c, scope));
    const seen = new Set<string>(),
      duplicates = new Set<string>();
    for (const c of selected) {
      if (seen.has(c.name)) duplicates.add(c.name);
      seen.add(c.name);
    }
    return selected.map((c) =>
      !duplicates.has(c.name)
        ? c
        : {
            ...c,
            name: [
              !scope.gamePlatform && platformLabel(c.gamePlatform),
              !scope.gameName && games.length > 1 && c.gameName,
              c.name
            ]
              .filter(Boolean)
              .join(" · ")
          }
    );
  }, [scope, cats, games]);
  return { categories, scope, games, choose };
}

export function CatalogScope({
  scope,
  games,
  onChange
}: {
  scope: Scope;
  games: string[];
  onChange: (s: Scope) => void;
}) {
  const options = ["全部游戏", ...games];
  const label = (
    <Text className="catalogScope__game">
      {scope.gameName || (games.length === 1 ? games[0] : "全部游戏")}
      {games.length > 1 ? " ▾" : ""}
    </Text>
  );
  return (
    <View className="catalogScope">
      <View className="catalogScope__tabs">
        {["", "pc", "mobile"].map((key) => (
          <View
            key={key || "all"}
            className={
              "catalogScope__tab" +
              ((scope.gamePlatform || "") === key ? " catalogScope__tab--on" : "")
            }
            onClick={() => {
              if (key !== (scope.gamePlatform || "")) onChange({ gamePlatform: key });
            }}
          >
            {platformLabel(key) || "全部"}
          </View>
        ))}
      </View>
      {games.length > 1 ? (
        <Picker
          mode="selector"
          range={options}
          value={games.indexOf(scope.gameName ?? "") + 1}
          onChange={(e) => onChange({ ...scope, gameName: games[Number(e.detail.value) - 1] })}
        >
          {label}
        </Picker>
      ) : (
        label
      )}
    </View>
  );
}
