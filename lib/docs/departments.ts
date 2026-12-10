// 部門の型と、新しく選べる部門の判定。クライアントからも読み込むため、サーバ専用のモジュールを import しないこと。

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
 * 選択肢に出す部門。BoX3 にない部門は新しく選べないので外す。
 * ただし、いま選ばれている部門は（BoX3 になくても）そのまま表示する
 */
export function selectableDepartments<T extends { id: number; box3Missing: boolean }>(list: T[], currentId?: number | string | null): T[] {
  return list.filter((d) => !d.box3Missing || (currentId !== undefined && currentId !== null && String(d.id) === String(currentId)));
}
