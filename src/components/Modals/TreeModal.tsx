import React, { useMemo, useState } from "react";
import { GitBranch, Tag } from "lucide-react";
import { usePiStore } from "../../store/usePiStore";
import type { SessionTreeNode } from "../../protocol/pi-rpc";
import { ModalShell } from "./ModalShell";
import { useI18n } from "../../i18n";
import { Checkbox, SegmentedControl } from "../ui/FormControls";

type TreeFilter = "default" | "no-tools" | "user-only" | "labeled-only" | "all";

interface FlattenedNode {
  node: SessionTreeNode;
  depth: number;
  role: string;
  preview: string;
  isLeaf: boolean;
}

function describeEntry(node: SessionTreeNode): { role: string; preview: string } {
  const e = node.entry;
  if (e.type === "message") {
    const msg = e.message as Record<string, unknown> | undefined;
    const role = String(msg?.role ?? "message");
    let text = "";
    const content = msg?.content;
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .map((b: Record<string, unknown>) =>
          b.type === "text"
            ? String(b.text ?? "")
            : b.type === "toolCall"
            ? `[tool: ${String(b.name ?? "")}]`
            : b.type === "thinking"
            ? "[thinking]"
            : ""
        )
        .filter(Boolean)
        .join(" ");
    } else if (role === "bashExecution") {
      text = `! ${String(msg?.command ?? "")}`;
    }
    return {
      role,
      preview: text.replace(/\s+/g, " ").trim().slice(0, 120) || `(${role})`,
    };
  }
  if (e.type === "compaction") return { role: "compaction", preview: String(e.summary ?? "").slice(0, 100) };
  if (e.type === "branch_summary") return { role: "branch", preview: String(e.summary ?? "").slice(0, 100) };
  if (e.type === "model_change") return { role: "model", preview: `${String(e.provider ?? "")}/${String(e.modelId ?? "")}` };
  if (e.type === "thinking_level_change") return { role: "thinking", preview: String(e.thinkingLevel ?? "") };
  return { role: e.type, preview: e.id };
}

function shouldShow(item: FlattenedNode, filter: TreeFilter): boolean {
  if (filter === "all") return true;
  if (filter === "labeled-only") return Boolean(item.node.label);
  if (filter === "user-only") return item.role === "user";
  if (filter === "no-tools") {
    return item.role !== "toolResult" && item.role !== "system" && item.role !== "usage" && item.role !== "custom";
  }
  // default: hide system & usage & label bookkeeping entries
  return !["system", "usage", "label", "session_info", "model_change", "thinking_level_change"].includes(
    item.role
  );
}

export const TreeModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const treeData = usePiStore((s) => s.treeData);
  const navigateTreeNode = usePiStore((s) => s.navigateTreeNode);
  const setTreeNodeLabel = usePiStore((s) => s.setTreeNodeLabel);
  const forkFromEntry = usePiStore((s) => s.forkFromEntry);
  const bridgeLoaded = usePiStore((s) => s.processInfo?.bridgeLoaded);

  const [filter, setFilter] = useState<TreeFilter>("default");
  const [summarizeOnSwitch, setSummarizeOnSwitch] = useState(false);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");

  const flatNodes = useMemo(() => {
    const out: FlattenedNode[] = [];
    const walk = (nodes: SessionTreeNode[], depth: number) => {
      for (const n of nodes) {
        const { role, preview } = describeEntry(n);
        out.push({
          node: n,
          depth,
          role,
          preview,
          isLeaf: n.entry.id === treeData?.leafId,
        });
        if (n.children?.length) {
          walk(n.children, n.children.length > 1 ? depth + 1 : depth);
        }
      }
    };
    if (treeData?.tree) walk(treeData.tree, 0);
    return out.filter((item) => shouldShow(item, filter));
  }, [treeData, filter]);

  return (
    <ModalShell
      title={t("tree.title")}
      subtitle={t("tree.subtitle", {
        leaf: treeData?.leafId ?? t("tree.emptyLeaf"),
        count: flatNodes.length,
      })}
      width="700px"
      onClose={onClose}
      headerRight={
        <SegmentedControl
          value={filter}
          options={(["default", "no-tools", "user-only", "labeled-only", "all"] as const).map((f) => ({
            value: f,
            label: t(`tree.filter.${f}`),
          }))}
          onChange={setFilter}
        />
      }
    >
      <div className="mb-3 flex items-center justify-between text-[12px]">
        <Checkbox
          checked={summarizeOnSwitch}
          onChange={setSummarizeOnSwitch}
          label={t("tree.summarizeLabel")}
        />
        <span className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
          {bridgeLoaded ? t("tree.bridgeReady") : t("tree.forkFallback")}
        </span>
      </div>

      {flatNodes.length === 0 ? (
        <div className="py-12 text-center text-[13px]" style={{ color: "var(--text-tertiary)" }}>
          {t("tree.empty")}
        </div>
      ) : (
        <div className="space-y-1">
          {flatNodes.map((item) => {
            const id = item.node.entry.id;
            const isEditing = editingLabelId === id;

            return (
              <div
                key={id}
                className="group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors"
                style={{
                  marginLeft: `${Math.min(item.depth * 16, 96)}px`,
                  background: item.isLeaf ? "var(--bg-surface-active)" : "var(--bg-surface)",
                  border: `1px solid ${item.isLeaf ? "var(--border-medium)" : "var(--border-subtle)"}`,
                }}
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span
                    className="text-[10.5px] font-medium px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      background: "var(--bg-elevated)",
                      color:
                        item.role === "user"
                          ? "var(--status-info)"
                          : item.role === "assistant"
                          ? "var(--status-ok)"
                          : "var(--text-tertiary)",
                    }}
                  >
                    {item.role === "user"
                      ? t("tree.role.user")
                      : item.role === "assistant"
                      ? t("tree.role.assistant")
                      : item.role === "toolResult"
                      ? t("tree.role.toolResult")
                      : item.role === "bashExecution"
                      ? t("tree.role.bashExecution")
                      : item.role === "compaction"
                      ? t("tree.role.compaction")
                      : item.role === "branch"
                      ? t("tree.role.branch")
                      : item.role === "model"
                      ? t("tree.role.model")
                      : item.role === "thinking"
                      ? t("tree.role.thinking")
                      : item.role}
                  </span>

                  {item.node.label && (
                    <span
                      className="inline-flex items-center gap-1 text-[10.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                      style={{ background: "rgba(217,165,87,0.16)", color: "var(--energy-mid)" }}
                    >
                      <Tag size={10} />
                      {item.node.label}
                    </span>
                  )}

                  <span
                    className="truncate text-[12.5px]"
                    style={{ color: "var(--text-primary)" }}
                    title={item.preview}
                  >
                    {item.preview}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setEditingLabelId(null);
                        void setTreeNodeLabel(id, labelDraft);
                      }}
                      className="flex items-center gap-1"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={labelDraft}
                        onChange={(e) => setLabelDraft(e.target.value)}
                        placeholder={t("tree.labelPlaceholder")}
                        className="w-28 rounded px-1.5 py-0.5 text-[11px] outline-none"
                        style={{
                          background: "var(--bg-canvas)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-medium)",
                        }}
                      />
                    </form>
                  ) : (
                    <>
                      {bridgeLoaded && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingLabelId(id);
                            setLabelDraft(item.node.label ?? "");
                          }}
                          className="opacity-0 group-hover:opacity-100 rounded px-1.5 py-0.5 text-[11px] border-none bg-transparent cursor-pointer"
                          style={{ color: "var(--text-tertiary)" }}
                          title={t("tree.editLabel")}
                        >
                          <Tag size={11.5} />
                        </button>
                      )}

                      {item.role === "user" && (
                        <button
                          type="button"
                          onClick={() => void forkFromEntry(id)}
                          className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] border-none cursor-pointer"
                          style={{
                            background: "var(--bg-elevated)",
                            color: "var(--text-secondary)",
                          }}
                          title={t("tree.forkTip")}
                        >
                          <GitBranch size={11} />
                          <span>{t("tree.fork")}</span>
                        </button>
                      )}

                      {!item.isLeaf ? (
                        <button
                          type="button"
                          onClick={() =>
                            void navigateTreeNode(id, { summarize: summarizeOnSwitch })
                          }
                          className="rounded px-2 py-0.5 text-[11px] font-medium border-none cursor-pointer"
                          style={{
                            background: "var(--bg-elevated)",
                            color: "var(--text-primary)",
                          }}
                        >
                          {t("tree.switchHere")}
                        </button>
                      ) : (
                        <span
                          className="text-[10.5px] font-mono px-1.5"
                          style={{ color: "var(--status-ok)" }}
                        >
                          {t("tree.currentHead")}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </ModalShell>
  );
};
