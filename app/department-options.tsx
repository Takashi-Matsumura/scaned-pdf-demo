import { groupDepartments, selectableDepartments, type Department } from "@/lib/docs/departments";

/**
 * 部署の <option> を BoX3 の本部ごとの <optgroup> にまとめて出す（<select> の中に置く）。
 * 部署が多くても本部の見出しで探せるようにする。
 * - selectable: BoX3 にない部署を外す（currentId の部署だけは残す）
 * - withCode: 部署コードも表示する
 */
export default function DepartmentOptions({
  departments,
  selectable = false,
  currentId,
  withCode = false,
}: {
  departments: Department[];
  selectable?: boolean;
  currentId?: number | string | null;
  withCode?: boolean;
}) {
  const list = selectable ? selectableDepartments(departments, currentId) : departments;
  const groups = groupDepartments(list);
  const option = (d: Department) => (
    <option key={d.id} value={d.id}>
      {d.name}
      {withCode ? `（${d.code}）` : ""}
      {d.box3Missing ? "・BoX3 にない" : ""}
    </option>
  );
  // 本部が 1 つもない（BoX3 と同期していない）ときは、見出しなしで並べる
  if (groups.length === 1 && groups[0].label === "手動で作成") return <>{list.map(option)}</>;
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.departments.map(option)}
        </optgroup>
      ))}
    </>
  );
}
