// src/App.tsx
import  { useEffect, useRef, useState } from "react";
import * as d3 from "d3";
import {create} from "zustand";
import Ajv from "ajv";
import { v4 as uuidv4 } from "uuid";
import { differenceInYears, parseISO, format } from "date-fns";
import debounce from "debounce";

/**
 * Read-only Family Tree App (single-file)
 *
 * Place this as src/App.tsx and run dev server.
 */

/* ===========================
   Types & Sample Data
   =========================== */

type Gender = "male" | "female" | "other";

interface Location {
  city?: string;
  country?: string;
}

interface Member {
  id: string;
  fullName: string;
  gender: Gender;
  birthDate?: string;
  age?: number;
  deathDate?: string;
  isAlive: boolean;
  location?: Location;
  photo?: string;
  parents: string[];
  spouses: string[];
  children: string[];
  siblings?: string[];
  occupation?: string;
  contact?: string;
  notes?: string;
}

interface UISnapshot {
  expandedNodeIds: string[];
  focusedNodeId?: string | null;
  zoom: number;
  pan: { x: number; y: number };
}

interface Snapshot {
  meta: { version: string; timestamp: string };
  ui: UISnapshot;
  members: Member[];
}

/* -------------------------
   JSON Schema (for reference)
   ------------------------- */
const SCHEMA_JSON = {
  $id: "https://example.com/family-tree.schema.json",
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "FamilyTreeSnapshot",
  type: "object",
  required: ["meta", "ui", "members"],
  properties: {
    meta: {
      type: "object",
      properties: {
        version: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
      },
      required: ["version", "timestamp"],
    },
    ui: {
      type: "object",
      properties: {
        expandedNodeIds: { type: "array", items: { type: "string" } },
        focusedNodeId: { type: ["string", "null"] },
        zoom: { type: "number" },
        pan: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] },
      },
      required: ["expandedNodeIds", "focusedNodeId", "zoom", "pan"],
    },
    members: { type: "array", items: { type: "object" } },
  },
};

/* -------------------------
   Sample data (read-only)
   ------------------------- */
const SAMPLE_DATA: Snapshot = {
  meta: { version: "1.0", timestamp: "2025-11-15T00:00:00Z" },
  ui: { expandedNodeIds: [], focusedNodeId: "1", zoom: 1, pan: { x: 0, y: 0 } },
  members: [
    { id: "1", fullName: "Arjun Sharma", gender: "male", birthDate: "1975-04-12", isAlive: true, location: { city: "Mumbai", country: "India" }, photo: "", parents: ["3", "4"], spouses: ["2"], children: ["5", "6"], occupation: "Engineer", notes: "Root person." },
    { id: "2", fullName: "Leela Sharma", gender: "female", birthDate: "1978-09-03", isAlive: true, location: { city: "Mumbai", country: "India" }, photo: "", parents: [], spouses: ["1"], children: ["5", "6"] },
    { id: "3", fullName: "Ramesh Sharma", gender: "male", birthDate: "1950-01-11", deathDate: "2015-06-01", isAlive: false, location: { city: "Kanpur", country: "India" }, photo: "", parents: [], spouses: ["4"], children: ["1"] },
    { id: "4", fullName: "Savitri Sharma", gender: "female", birthDate: "1952-02-20", isAlive: true, location: { city: "Kanpur", country: "India" }, photo: "", parents: [], spouses: ["3"], children: ["1"] },
    { id: "5", fullName: "Maya Sharma", gender: "female", birthDate: "2000-08-15", isAlive: true, parents: ["1", "2"], spouses: [], children: [] },
    { id: "6", fullName: "Rohan Sharma", gender: "male", birthDate: "2003-11-05", isAlive: true, parents: ["1", "2"], spouses: [], children: [] },
    { id: "7", fullName: "Anita Verma", gender: "female", birthDate: "1976-12-02", isAlive: true, parents: [], spouses: [], children: [], notes: "Unrelated example." },
    { id: "8", fullName: "Deepak Sharma", gender: "male", birthDate: "1973-07-11", isAlive: true, parents: ["9", "10"], spouses: ["11"], children: ["1"] },
    { id: "9", fullName: "Gopal Sharma", gender: "male", birthDate: "1948-11-03", isAlive: false, deathDate: "2010-01-01", parents: [], spouses: ["10"], children: ["8"] },
    { id: "10", fullName: "Rajeshwari Sharma", gender: "female", birthDate: "1950-05-05", isAlive: true, parents: [], spouses: ["9"], children: ["8"] },
    { id: "11", fullName: "Kavita Sharma", gender: "female", birthDate: "1974-03-09", isAlive: true, parents: [], spouses: ["8"], children: ["1"] },
  ],
};

const SELF_ID: string = (SAMPLE_DATA.ui as any).selfId || SAMPLE_DATA.ui.focusedNodeId || (SAMPLE_DATA.members[0] && SAMPLE_DATA.members[0].id);

/* ===========================
   Validation utils (ajv)
   =========================== */
const ajv = new Ajv({ allErrors: true, strict: false });
const validateSchema = ajv.compile(SCHEMA_JSON as any);

function validateSnapshot(snapshot: any) {
  const valid = validateSchema(snapshot);
  return { valid, errors: validateSchema.errors || [] };
}

/* ===========================
   Relationship helper (read-only)
   =========================== */

/** Best-effort BFS and ancestor heuristic for descriptor (read-only) */
function computeRelationship(rootId: string | undefined, targetId: string | undefined, membersMap: Record<string, Member>) {
  if (!rootId || !targetId) return { path: [], descriptor: "No member selected." };
  if (rootId === targetId) return { path: [rootId], descriptor: "Self" };

  const adjacency: Record<string, Set<string>> = {};
  Object.values(membersMap).forEach((m) => {
    adjacency[m.id] = adjacency[m.id] || new Set();
    m.parents.forEach((p) => adjacency[m.id].add(p));
    m.children.forEach((c) => adjacency[m.id].add(c));
    m.spouses.forEach((s) => adjacency[m.id].add(s));
    m.parents.forEach((p) => {
      adjacency[p] = adjacency[p] || new Set();
      adjacency[p].add(m.id);
    });
    m.children.forEach((c) => {
      adjacency[c] = adjacency[c] || new Set();
      adjacency[c].add(m.id);
    });
    m.spouses.forEach((s) => {
      adjacency[s] = adjacency[s] || new Set();
      adjacency[s].add(m.id);
    });
  });

  // BFS
  const q: string[] = [rootId];
  const prev: Record<string, string | null> = { [rootId]: null };
  let found = false;
  while (q.length && !found) {
    const cur = q.shift()!;
    for (const nei of adjacency[cur] || []) {
      if (prev[nei] === undefined) {
        prev[nei] = cur;
        if (nei === targetId) { found = true; break; }
        q.push(nei);
      }
    }
  }
  if (!found) return { path: [], descriptor: "No known relation." };
  const path: string[] = [];
  let cur: string | null = targetId;
  while (cur) { path.unshift(cur); cur = prev[cur] || null; }

  const len = path.length - 1;
  if (len === 1) {
    const a = membersMap[path[0]], b = membersMap[path[1]];
    if (a.parents.includes(b.id)) return { path, descriptor: "Parent" };
    if (a.children.includes(b.id)) return { path, descriptor: "Child" };
    if (a.spouses.includes(b.id)) return { path, descriptor: "Spouse" };
    return { path, descriptor: "Direct relation" };
  }
  if (len === 2) {
    const [r, m, t] = path;
    const rM = membersMap[r], tM = membersMap[t];
    if (rM.parents.includes(m) && tM.parents.includes(m)) return { path, descriptor: "Sibling" };
    return { path, descriptor: "Close relation" };
  }

  // ancestor heuristic
  function ancestorsWithDist(id: string) {
    const res: Record<string, number> = {};
    const q2: Array<{ id: string; d: number }> = [{ id, d: 0 }];
    const seen = new Set<string>();
    while (q2.length) {
      const { id: curId, d } = q2.shift()!;
      if (seen.has(curId)) continue;
      seen.add(curId);
      res[curId] = d;
      const m = membersMap[curId];
      for (const p of m.parents) q2.push({ id: p, d: d + 1 });
    }
    return res;
  }
  const aAnc = ancestorsWithDist(rootId);
  const bAnc = ancestorsWithDist(targetId);
  let bestAnc: string | null = null; let bestScore = Infinity;
  for (const k of Object.keys(aAnc)) {
    if (bAnc[k] !== undefined) {
      const score = aAnc[k] + bAnc[k];
      if (score < bestScore) { bestScore = score; bestAnc = k; }
    }
  }
  if (bestAnc) {
    const up = aAnc[bestAnc], down = bAnc[bestAnc];
    if (up === 1 && down === 1) return { path, descriptor: "Sibling (share parent)" };
    if (up === 1 && down === 2) return { path, descriptor: "Aunt/Uncle" };
    if (up === 2 && down === 1) return { path, descriptor: "Niece/Nephew" };
    const cousinDegree = Math.min(up, down) - 1;
    const removed = Math.abs(up - down);
    if (cousinDegree >= 1) {
      const nth = cousinDegree;
      const nthText = `${nth} ${nth === 1 ? "st" : nth === 2 ? "nd" : "th"} cousin${removed ? ` ${removed} times removed` : ""}`;
      return { path, descriptor: nthText };
    }
    return { path, descriptor: `Related via ancestor (${bestAnc}) ${up}↑ ${down}↓` };
  }
  return { path, descriptor: `Related via path length ${len}` };
}

/* ===========================
   Read-only Zustand store
   =========================== */

interface ReadOnlyState {
  members: Record<string, Member>;
  rootId?: string | null;
  expandedNodeIds: Set<string>;
  focusedNodeId?: string | null;
  ui: { zoom: number; pan: { x: number; y: number }; highContrast: boolean };
  // actions (read-only actions: focus & UI)
  setFocused: (id?: string | null) => void;
  setUI: (patch: Partial<ReadOnlyState["ui"]>) => void;
  toggleExpandedUI: (id: string) => void; // toggles expanded set (non destructive to members)
}

const useROStore = create<ReadOnlyState>((set) => {
  const membersMap: Record<string, Member> = {};
  SAMPLE_DATA.members.forEach((m) => membersMap[m.id] = m);
  return {
    members: membersMap,
    rootId: SAMPLE_DATA.ui.focusedNodeId || SAMPLE_DATA.members[0].id,
    expandedNodeIds: new Set(SAMPLE_DATA.ui.expandedNodeIds),
    focusedNodeId: SAMPLE_DATA.ui.focusedNodeId || SAMPLE_DATA.members[0].id,
    ui: { zoom: SAMPLE_DATA.ui.zoom || 1, pan: SAMPLE_DATA.ui.pan || { x: 0, y: 0 }, highContrast: false },
    setFocused: (id) => set({ focusedNodeId: id || null }),
    setUI: (patch) => set((s) => ({ ui: { ...s.ui, ...(patch as any) } })),
    toggleExpandedUI: (id) => set((s) => {
      const next = new Set(s.expandedNodeIds);
      if (next.has(id)) next.delete(id); else next.add(id);
      return { expandedNodeIds: next };
    }),
  };
});

/* ===========================
   Small helpers
   =========================== */

const newId = () => uuidv4();
function ageOrLifespan(m: Member) {
  if (m.birthDate) {
    const born = parseISO(m.birthDate);
    if (!m.isAlive && m.deathDate) {
      const died = parseISO(m.deathDate);
      const yrs = differenceInYears(died, born);
      return `${format(born, "yyyy")}–${format(died, "yyyy")} (${yrs} yrs)`;
    } else {
      const yrs = differenceInYears(new Date(), born);
      return `${format(born, "yyyy")} (age ${yrs})`;
    }
  }
  if (typeof m.age === "number") return `${m.age} yrs`;
  return "—";
}

/* ===========================
   Components
   =========================== */

/* Header: search + zoom + high-contrast + export snapshot (download) */
function Header() {
  const members = useROStore((s) => s.members);
  const focused = useROStore((s) => s.focusedNodeId);
  const setFocused = useROStore((s) => s.setFocused);
  const ui = useROStore((s) => s.ui);
  const setUI = useROStore((s) => s.setUI);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Member[]>([]);

  useEffect(() => {
    if (!query) return setResults([]);
    const q = query.toLowerCase().trim();
    const res = Object.values(members).filter((m) => {
      const nameMatch = m.fullName && m.fullName.toLowerCase().includes(q);
      const city = (m.location && m.location.city) ? m.location.city.toLowerCase() : "";
      const country = (m.location && m.location.country) ? m.location.country.toLowerCase() : "";
      const placeMatch = city.includes(q) || country.includes(q);
      return nameMatch || placeMatch;
    }).slice(0, 10);
    setResults(res);
  }, [query, members]);

  function exportSnapshot() {
    const snap: Snapshot = {
      meta: { version: "1.0", timestamp: new Date().toISOString() },
      ui: { expandedNodeIds: Array.from(useROStore.getState().expandedNodeIds), focusedNodeId: useROStore.getState().focusedNodeId || null, zoom: ui.zoom, pan: ui.pan },
      members: Object.values(members),
    };
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `family-tree-readonly-${new Date().toISOString()}.json`; a.click(); URL.revokeObjectURL(url);
  }

  return (
    <header className="w-full flex items-center justify-between p-3 border-b bg-white">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">Family Tree</h1>
      </div>

      <div className="flex-1 px-4">
        <div className="relative">
          <input className="w-full rounded p-2 border" placeholder="Search by name or place..." value={query} onChange={(e) => setQuery(e.target.value)} />
          {results.length > 0 && (
            <ul className="absolute z-40 bg-white border w-full mt-1 max-h-56 overflow-auto">
              {results.map((r) => (
                <li key={r.id} className="p-2 hover:bg-gray-100 cursor-pointer" onClick={() => { setFocused(r.id); setQuery(""); }}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium">{r.fullName}</div>
                      <div className="text-xs text-gray-500">{(r.location && `${r.location.city || ''}${r.location.city ? ', ' : ''}${r.location.country || ''}`) || 'Location unknown'}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 pr-3">
        <button className="px-2 py-1 border rounded" onClick={() => setUI({ zoom: Math.max(0.5, ui.zoom - 0.1) })}>−</button>
        <div className="px-2">{Math.round(ui.zoom * 100)}%</div>
        <button className="px-2 py-1 border rounded" onClick={() => setUI({ zoom: Math.min(3, ui.zoom + 0.1) })}>+</button>
        <button className="ml-3 px-2 py-1 border rounded" onClick={exportSnapshot}>Export JSON</button>
      </div>
    </header>
  );
}


/* TreeCanvas: D3-managed read-only visualization with improved node design */
function TreeCanvas() {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const members = useROStore((s) => s.members);
  const focusedId = useROStore((s) => s.focusedNodeId);
  const setFocused = useROStore((s) => s.setFocused);
  const expanded = useROStore((s) => s.expandedNodeIds);
  const toggleExpanded = useROStore((s) => s.toggleExpandedUI);
  const ui = useROStore((s) => s.ui);
  const setUI = useROStore((s) => s.setUI);
  const rootId = useROStore((s) => s.rootId) || Object.keys(members)[0];

  // Build hierarchy focused on descendants of top-most ancestor of rootId
  function buildHierarchyForRoot(focusId: string) {
    // create local copy of nodes with inferred parents for spouses
    const nodes: Record<string, any> = {};
    function ensureNode(id: string) {
      if (!nodes[id]) {
        const base = members[id];
        if (!base) {
          nodes[id] = { id, fullName: "Unknown", parents: [], children: [], spouses: [] };
        } else {
          // shallow clone so we don't mutate global members
          nodes[id] = { ...base, id, parents: [...(base.parents || [])], children: [...(base.children || [])], spouses: [...(base.spouses || [])] };
        }
      }
      return nodes[id];
    }
    // create nodes for everyone
    Object.keys(members).forEach((id) => ensureNode(id));

    // infer parent link for spouses: if a member A has spouses, and A has parents but spouse has no parents,
    // copy A.parents to spouse's parents for visualization purpose only.
    Object.values(nodes).forEach((n: any) => {
      if (n.spouses && n.spouses.length) {
        n.spouses.forEach((sId: string) => {
          const sNode = ensureNode(sId);
          if ((!sNode.parents || sNode.parents.length === 0) && (n.parents && n.parents.length > 0)) {
            // add inferred parents if they don't already exist
            n.parents.forEach((p: string) => {
              if (!sNode.parents.includes(p)) sNode.parents.push(p);
            });
          }
        });
      }
    });

    // method to find top ancestor starting from focusId (climb parents until none)
    function findTopAncestor(id: string) {
      const visited = new Set<string>();
      let cur = id;
      while (true) {
        const node = nodes[cur];
        if (!node) break;
        // if no parents or parents not present in dataset -> stop
        const validParents = (node.parents || []).filter((p: string) => nodes[p]);
        if (!validParents || validParents.length === 0) break;
        // prefer the first parent for climbing (heuristic)
        const next = validParents[0];
        if (visited.has(next)) break;
        visited.add(next);
        cur = next;
      }
      return cur;
    }

    const topAncestor = findTopAncestor(focusId);

    // now build parent->children relationships for the visualization
    // reset children arrays
    Object.values(nodes).forEach((n: any) => n._children = []);
    Object.values(nodes).forEach((n: any) => {
      (n.parents || []).forEach((p: string) => {
        if (nodes[p]) {
          nodes[p]._children = nodes[p]._children || [];
          // avoid duplicates
          if (!nodes[p]._children.some((c: any) => c.id === n.id)) nodes[p]._children.push(nodes[n.id]);
        }
      });
    });

    // as fallback, any node without any parents becomes child of a virtual root (so the tree still displays)
    const virtualRootId = "__virtual_root__";
    nodes[virtualRootId] = { id: virtualRootId, fullName: "", _children: [] };
    Object.values(nodes).forEach((n: any) => {
      if (n.id === virtualRootId) return;
      const hasParent = (n.parents || []).some((p: string) => nodes[p]);
      if (!hasParent) {
        // attach to virtual root only if it's not the chosen topAncestor's ancestors
        nodes[virtualRootId]._children.push(n);
      }
    });

    // If topAncestor has parents -> actually topAncestor is not topmost; handle accordingly by using findTopAncestor above.
    // final root for d3.hierarchy
    const rootNode = nodes[topAncestor] || nodes[virtualRootId];
    // ensure children array available for d3.hierarchy
    function attachChildren(n: any) {
      n.children = n._children && n._children.length ? n._children : null;
      if (n.children) n.children.forEach(attachChildren);
    }
    attachChildren(rootNode);
    return rootNode;
  }

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    d3.select(svgEl).selectAll("*").remove();

    svgEl.style.fontFamily = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial";
    svgEl.style.fontSize = "12px";

    const width = svgEl.clientWidth || 1200;
    const height = svgEl.clientHeight || 700;

    // build hierarchical data for focused root
    const focus = SELF_ID;
    const rootNode = buildHierarchyForRoot(focus);

    const d3Root = d3.hierarchy(rootNode, (d: any) => d.children);
    // nodeSize: [verticalSpacing, horizontalSpacing] but d3.tree uses x,y coordinates (x down, y across)
    // we want generations across the horizontal (y) axis and rows vertically (x)
    const horizontalSpacing = 160; // distance between generations
    const verticalSpacing = 100; // distance between rows
    const treeLayout = d3.tree().nodeSize([verticalSpacing, horizontalSpacing]);
    treeLayout(d3Root);

    const svg = d3.select(svgEl).attr("tabindex", 0).attr("role", "tree");

    // defs
    const defs = svg.append("defs");
    defs.append("filter").attr("id", "node-shadow").html(`<feDropShadow dx='0' dy='2' stdDeviation='4' flood-color='#000' flood-opacity='0.10'/>`);
    defs.append("filter").attr("id", "node-glow").html(`<feGaussianBlur stdDeviation='3' result='coloredBlur'/><feMerge><feMergeNode in='coloredBlur'/><feMergeNode in='SourceGraphic'/></feMerge>`);

    // compute extents for centering
    const xs = d3Root.descendants().map((d: any) => d.x);
    const ys = d3Root.descendants().map((d: any) => d.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    const margin = 20;
    const initialTranslateX = width / 2 - midY;
    const initialTranslateY = height / 2 - midX;

    const g = svg.append("g").attr("class", "tree-group")
      .attr("transform", `translate(${initialTranslateX + (ui.pan.x || 0)},${initialTranslateY + (ui.pan.y || 0)}) scale(${ui.zoom || 1})`);

    const linkGen = d3.linkHorizontal().x((d: any) => d.y).y((d: any) => d.x);

    g.append("g").attr("class", "links").selectAll("path").data(d3Root.links()).join("path")
      .attr("d", (d: any) => linkGen(d as any) as any)
      .attr("fill", "none").attr("stroke", "#CBD5E1").attr("stroke-width", 1.2);

    // Node group with card visuals
    const node = g.append("g").attr("class", "nodes").selectAll("g").data(d3Root.descendants()).join("g")
      .attr("transform", (d: any) => `translate(${d.y},${d.x})`)
      .attr("role", "treeitem")
      .attr("tabindex", 0)
      .style("cursor", "pointer");

    node.each(function (d: any) {
      const sel = d3.select(this);
      // note: if the root of hierarchy is virtual root, it has empty name — avoid rendering virtual node
      const m: Member = d.data && d.data.id && d.data.id.startsWith("__virtual") ? { id: d.data.id, fullName: "", gender: "other", isAlive: true, parents: [], spouses: [], children: [] } as any : d.data;

      // skip rendering invisible virtual root
      if (m.id && m.id === "__virtual_root__") {
        sel.style("display", "none");
        return;
      }

      // compact container
      const cardW = 150; const cardH = 64;
      const rx = 10; const ry = 10;
      sel.append("rect")
        .attr("class", "card-bg")
        .attr("x", -cardW/2).attr("y", -cardH/2)
        .attr("rx", rx).attr("ry", ry)
        .attr("width", cardW).attr("height", cardH)
        .attr("fill", (m as any).isAlive ? "#ffffff" : "#fbfbfc")
        .attr("stroke", (m.id === focusedId) ? "#2563EB" : (m.gender === 'male' ? '#0ea5a4' : m.gender === 'female' ? '#f472b6' : '#a78bfa'))
        .attr("stroke-width", (m.id === focusedId) ? 2.2 : 1)
        .attr("filter", "url(#node-shadow)")
        .style("transition", "transform 120ms, stroke-width 120ms");

      // Avatar circle on the left
      const avatarR = 22;
      const avatarCX = -cardW/2 + avatarR + 8;
      const avatarCY = 0;
      if ((m as any).photo) {
        sel.append('image').attr('href', (m as any).photo).attr('x', avatarCX - avatarR).attr('y', avatarCY - avatarR).attr('width', avatarR*2).attr('height', avatarR*2)
          .attr('clip-path', `circle(${avatarR}px at ${avatarCX}px ${avatarCY}px)`);
      } else {
        const color = (m as any).gender === 'male' ? '#06b6d4' : (m as any).gender === 'female' ? '#fb7185' : '#8b5cf6';
        sel.append('circle').attr('cx', avatarCX).attr('cy', avatarCY).attr('r', avatarR).attr('fill', color).attr('opacity', 0.12);
        sel.append('text').attr('x', avatarCX).attr('y', avatarCY + 3).attr('text-anchor', 'middle').attr('dominant-baseline', 'middle')
          .attr('font-size', 11).attr('fill', '#111').text(((m.fullName || '??') as string).split(' ').map(s => s[0]).slice(0,2).join(''));
      }

      // Name only
      sel.append('text').attr('x', avatarCX + avatarR + 8).attr('y', -4).attr('font-size', 12).attr('font-weight', 600)
        .text((m.fullName || '').length > 30 ? (m.fullName || '').slice(0, 28) + '…' : (m.fullName || '')).append('title').text(m.fullName || '');

      // Relationship to focus (single-line, compact)
      const rel = computeRelationship(SELF_ID, m.id, members).descriptor;
      sel.append('text').attr('x', avatarCX + avatarR + 8).attr('y', 14).attr('font-size', 10).attr('fill', '#6b7280')
        .text(rel.length > 32 ? rel.slice(0, 30) + '…' : rel);

      // focused dot
      if (m.id === focusedId) {
        sel.append('circle').attr('cx', cardW/2 - 12).attr('cy', -cardH/2 + 12).attr('r', 5).attr('fill', '#2563EB');
      }

    });

    node.on('mouseover', function () {
      d3.select(this).select('rect.card-bg').attr('transform', 'translate(0,-3)').attr('filter', 'url(#node-glow)');
    });
    node.on('mouseout', function () {
      d3.select(this).select('rect.card-bg').attr('transform', null).attr('filter', 'url(#node-shadow)');
    });

    // Click: focus and toggle expanded (UI store)
    node.on("click", function (_ev: any, d: any) {
      setFocused(d.data.id);
      toggleExpanded(d.data.id);
    });

    node.on("dblclick", function (_ev: any, d: any) {
      const traverse = (n: any, setOpen: boolean) => {
        const id = n.data.id;
        if (setOpen) expanded.add(id); else expanded.delete(id);
        n.children?.forEach((c: any) => traverse(c, setOpen));
      };
      const isOpen = expanded.has(d.data.id);
      traverse(d, !isOpen);
      toggleExpanded(d.data.id);
    });

    const zoomed = (event: any) => {
      g.attr("transform", event.transform);
      setUI({ zoom: event.transform.k, pan: { x: event.transform.x, y: event.transform.y } });
    };

    const zoom = d3.zoom().scaleExtent([0.25, 3]).on("zoom", debounce(zoomed, 50));
    d3.select(svgEl).call(zoom as any);

    // keyboard navigation
    const svgNode = svgEl;
    const keyHandler = (ev: KeyboardEvent) => {
      if (!focusedId) return;
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
      if (!keys.includes(ev.key)) return;
      ev.preventDefault();
      const cur = members[focusedId];
      if (!cur) return;
      if (ev.key === "ArrowLeft" && cur.parents.length) setFocused(cur.parents[0]);
      else if (ev.key === "ArrowRight" && cur.children.length) setFocused(cur.children[0]);
      else if (ev.key === "ArrowUp" && cur.spouses.length) setFocused(cur.spouses[0]);
      else if (ev.key === "ArrowDown") setFocused(rootId);
    };
    svgNode.addEventListener("keydown", keyHandler);

    return () => {
      d3.select(svgEl).on(".zoom", null);
      svgNode.removeEventListener("keydown", keyHandler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    members,
    // expanded is a Set — use stable string key for effect deps
    Array.from(expanded).join(","),
    ui.zoom,
    ui.pan.x,
    ui.pan.y,
    focusedId,
    rootId,
  ]);

  return (
    <div className="flex-1 relative">
      <svg ref={svgRef} width="100%" height="100%" style={{ minHeight: 520 }} aria-label="Family tree canvas" />
      <div style={{ position: "absolute", right: 10, bottom: 10, width: 240, background: "rgba(255,255,255,0.95)", borderRadius: 6, padding: 6 }}>
      </div>
    </div>
  );
}

/* DetailsPanel: view-only */
function DetailsPanel() {
  const focusedId = useROStore((s) => s.focusedNodeId);
  const members = useROStore((s) => s.members);
  if (!focusedId || !members[focusedId]) {
    return (
      <aside className="w-96 border-l p-4 bg-white">
        <div className="text-gray-500">Select a person to view details</div>
      </aside>
    );
  }
  const m = members[focusedId];
  const root = useROStore.getState().rootId;

  return (
    <aside className="w-96 border-l p-4 bg-white" role="region" aria-label="Details panel">
      <div className="flex items-start gap-3">
        <div style={{ width: 72, height: 72, borderRadius: 8, background: "#f3f4f6" }}>
          {m.photo ? <img src={m.photo} alt={m.fullName} style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8 }} /> : <div className="p-4">{m.fullName.split(" ").map((s) => s[0]).slice(0, 2).join("")}</div>}
        </div>
        <div className="flex-1">
          <h2 className="font-semibold text-lg">{m.fullName}</h2>
          <div className="text-sm text-gray-500">{ageOrLifespan(m)}</div>
          <div className="text-xs text-gray-400">{m.isAlive ? "Alive" : "Deceased"}</div>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <div><strong>Occupation:</strong> {m.occupation || "—"}</div>
        <div><strong>Location:</strong> {(m.location && `${m.location.city || ""}${m.location.city ? ", " : ""}${m.location.country || ""}`) || "—"}</div>
        <div><strong>Parents:</strong> {m.parents.map((pid) => members[pid]?.fullName || "Unknown").join(", ") || "—"}</div>
        <div><strong>Spouses:</strong> {m.spouses.map((pid) => members[pid]?.fullName || "Unknown").join(", ") || "—"}</div>
        <div><strong>Children:</strong> {m.children.map((pid) => members[pid]?.fullName || "Unknown").join(", ") || "—"}</div>
        <div><strong>Notes:</strong> {m.notes || "—"}</div>
        <div><strong>Relationship to self:</strong> {computeRelationship(SELF_ID, m.id, members).descriptor}</div>      </div>

    </aside>
  );
}


/* Main App */
export default function FamilyTree() {
  return (
    <div className="h-screen flex flex-col bg-gray-50">
      <Header />
      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-auto">
          <TreeCanvas />
        </div>
        <DetailsPanel />
      </div>
      <footer className="p-2 text-xs text-gray-500 text-center">View-only • Sample data embedded • JSON Schema included for reference</footer>
    </div>
  );
}

/* Export small helpers for testing if needed */
export const _RO_readonly_exports = { SAMPLE_DATA, SCHEMA_JSON, computeRelationship, validateSnapshot };
