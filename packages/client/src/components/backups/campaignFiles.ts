import { apiUrl, getToken } from "../../api";

/** Download the campaign as a .tfcampaign file (DM only). */
export async function downloadCampaignFile(campaignId: string) {
  const res = await fetch(apiUrl(`/api/campaigns/${campaignId}/bundle`), { headers: { authorization: `Bearer ${getToken() ?? ""}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || `HTTP ${res.status}`);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "campaign.tfcampaign";
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}

export type ImportResult = { campaignId: string; name: string; replaced: boolean; rows: number; files: number };

/** Upload a .tfcampaign file. replace overwrites the same campaign (its DM only); copy imports it under new ids. */
export async function importCampaignFile(file: File, mode: "new" | "replace" | "copy" = "new"): Promise<ImportResult> {
  const res = await fetch(apiUrl(`/api/campaign-import${mode === "new" ? "" : `?${mode}=1`}`), {
    method: "POST",
    headers: { authorization: `Bearer ${getToken() ?? ""}`, "content-type": "application/octet-stream" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status });
  return data as ImportResult;
}
