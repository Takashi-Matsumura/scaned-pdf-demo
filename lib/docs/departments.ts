// 部署の型と、新しく選べる部署の判定。クライアントからも読み込むため、サーバ専用のモジュールを import しないこと。

export type Department = {
  id: number;
  code: string;
  name: string;
  /** BoX3 の本部名（BoX3 と結び付いていなければ null） */
  box3ParentName: string | null;
  /** BoX3 と結び付いている */
  box3Linked: boolean;
  /** 以前 BoX3 から取り込んだが、いまの BoX3 にはない */
  box3Missing: boolean;
};

/**
 * 選択肢に出す部署。BoX3 にない部署は新しく選べないので外す。
 * ただし、いま選ばれている部署は（BoX3 になくても）そのまま表示する
 */
export function selectableDepartments<T extends { id: number; box3Missing: boolean }>(list: T[], currentId?: number | string | null): T[] {
  return list.filter((d) => !d.box3Missing || (currentId !== undefined && currentId !== null && String(d.id) === String(currentId)));
}

export type DepartmentGroup<T> = { label: string; departments: T[] };

/** 選択肢や一覧を BoX3 の本部ごとにまとめる（BoX3 と結び付いていない部署は最後の「手動で作成」） */
export function groupDepartments<T extends { box3ParentName: string | null }>(list: T[]): DepartmentGroup<T>[] {
  const groups = new Map<string, T[]>();
  const manual: T[] = [];
  for (const d of list) {
    if (!d.box3ParentName) manual.push(d);
    else groups.set(d.box3ParentName, [...(groups.get(d.box3ParentName) ?? []), d]);
  }
  const result = [...groups].map(([label, departments]) => ({ label, departments }));
  if (manual.length > 0) result.push({ label: "手動で作成", departments: manual });
  return result;
}
