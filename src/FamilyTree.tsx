import React, { useEffect, useRef } from "react";
import * as d3 from "d3";

// FamilyTree_clean.tsx
// Read-only React component that renders a full genealogy graph anchored on `self` using D3
// Nodes display ONLY: name and relation-to-self. Node color is determined by gender (male/female/unknown).

type Person = {
  id: string;
  name: string;
  age?: number;
  isAlive?: boolean;
  gender?: string; // "male" | "female" | undefined
  place?: string;
  occupation?: string;
  picture?: string;
};

type Marriage = {
  id: string;
  partners: string[];
  startDate?: string | null;
  endDate?: string | null;
  notes?: string;
};

type Relationship = {
  type:
    | "parent"
    | "spouse"
    | "guardian"
    | "adoptive_parent"
    | "step_parent"
    | "sibling"
    | "cousin"
    | "grandparent"
    | string;
  from: string;
  to: string;
  marriageId?: string;
  startDate?: string;
  endDate?: string;
  notes?: string;
};

type Genealogy = {
  self: string;
  persons: Person[];
  marriages?: Marriage[];
  relationships: Relationship[];
};

const NODE_WIDTH = 200;
const NODE_HEIGHT = 56;
const V_GAP = 120; // vertical gap between generations
const H_GAP = 40; // horizontal gap between nodes

export default function FamilyTree({
  data,
  width = 1200,
  height = 800,
}: {
  data: Genealogy;
  width?: number;
  height?: number;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!data) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    // Build lookup maps
    const personsById = new Map<string, Person>();
    (data.persons || []).forEach((p) => personsById.set(p.id, p));

    const spousesMap = new Map<string, Set<string>>();
    const parentsMap = new Map<string, Set<string>>();
    const childrenMap = new Map<string, Set<string>>();
    const siblingMap = new Map<string, Set<string>>();
    const extraTypes = new Map<string, Set<string>>();

    (data.relationships || []).forEach((r) => {
      if (r.type === "parent") {
        if (!parentsMap.has(r.to)) parentsMap.set(r.to, new Set());
        parentsMap.get(r.to)!.add(r.from);
        if (!childrenMap.has(r.from)) childrenMap.set(r.from, new Set());
        childrenMap.get(r.from)!.add(r.to);
      } else if (r.type === "spouse") {
        if (!spousesMap.has(r.from)) spousesMap.set(r.from, new Set());
        spousesMap.get(r.from)!.add(r.to);
        if (!spousesMap.has(r.to)) spousesMap.set(r.to, new Set());
        spousesMap.get(r.to)!.add(r.from);
      } else if (r.type === "sibling") {
        if (!siblingMap.has(r.from)) siblingMap.set(r.from, new Set());
        siblingMap.get(r.from)!.add(r.to);
        if (!siblingMap.has(r.to)) siblingMap.set(r.to, new Set());
        siblingMap.get(r.to)!.add(r.from);
      }
      const key = `${r.type}|${r.from}|${r.to}`;
      if (!extraTypes.has(r.type)) extraTypes.set(r.type, new Set());
      extraTypes.get(r.type)!.add(key);
    });

    const selfId = data.self;
    if (!personsById.has(selfId)) {
      console.error("self id not found in persons");
      return;
    }

    // BFS to assign generation levels (ancestors negative, self 0, descendants positive)
    const generation = new Map<string, number>();
    const visited = new Set<string>();
    const q: string[] = [];

    generation.set(selfId, 0);
    visited.add(selfId);
    q.push(selfId);

    while (q.length) {
      const id = q.shift()!;
      const gen = generation.get(id)!;
      // parents
      const parents = parentsMap.get(id);
      if (parents) {
        parents.forEach((pId) => {
          if (!visited.has(pId)) {
            visited.add(pId);
            generation.set(pId, gen - 1);
            q.push(pId);
          }
        });
      }
      // children
      const children = childrenMap.get(id);
      if (children) {
        children.forEach((cId) => {
          if (!visited.has(cId)) {
            visited.add(cId);
            generation.set(cId, gen + 1);
            q.push(cId);
          }
        });
      }
      // spouses
      const spouses = spousesMap.get(id);
      if (spouses) {
        spouses.forEach((sId) => {
          if (!visited.has(sId)) {
            visited.add(sId);
            generation.set(sId, gen);
            q.push(sId);
          }
        });
      }
      // siblings
      const siblings = siblingMap.get(id);
      if (siblings) {
        siblings.forEach((sibId) => {
          if (!visited.has(sibId)) {
            visited.add(sibId);
            generation.set(sibId, gen);
            q.push(sibId);
          }
        });
      }
    }

    // disconnected nodes
    (data.persons || []).forEach((p) => {
      if (!generation.has(p.id)) generation.set(p.id, 2);
    });

    // group by generation
    const genToNodes = new Map<number, string[]>();
    for (const [id, gen] of generation.entries()) {
      if (!genToNodes.has(gen)) genToNodes.set(gen, []);
      genToNodes.get(gen)!.push(id);
    }

    const gens = Array.from(genToNodes.keys()).sort((a, b) => a - b);

    // compute positions
    const nodes: { id: string; x: number; y: number; generation: number }[] = [];
    const totalGenerations = gens.length;
    const centerX = width / 2;
    const generationIndex = new Map<number, number>();
    gens.forEach((g, i) => generationIndex.set(g, i));

    gens.forEach((g) => {
      const ids = genToNodes.get(g)!;
      ids.sort((a, b) => {
        const na = (personsById.get(a)?.name || "").toLowerCase();
        const nb = (personsById.get(b)?.name || "").toLowerCase();
        return na.localeCompare(nb);
      });
      const rowIndex = generationIndex.get(g)!;
      const y = (rowIndex - (totalGenerations - 1) / 2) * V_GAP + height / 2;
      const totalWidth = ids.length * NODE_WIDTH + (ids.length - 1) * H_GAP;
      let startX = centerX - totalWidth / 2 + NODE_WIDTH / 2;
      ids.forEach((id) => {
        nodes.push({ id, x: startX, y, generation: g });
        startX += NODE_WIDTH + H_GAP;
      });
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // Compute relation label to self
    function getRelationLabel(targetId: string): string {
      if (targetId === selfId) return "You";
      if (spousesMap.get(selfId)?.has(targetId)) return "Spouse";
      if (parentsMap.get(selfId)?.has(targetId)) {
        const p = personsById.get(targetId);
        if (p?.gender === "female") return "Mother";
        if (p?.gender === "male") return "Father";
        return "Parent";
      }
      if (childrenMap.get(selfId)?.has(targetId)) {
        const p = personsById.get(targetId);
        if (p?.gender === "female") return "Daughter";
        if (p?.gender === "male") return "Son";
        return "Child";
      }
      if (siblingMap.get(selfId)?.has(targetId)) {
        const p = personsById.get(targetId);
        if (p?.gender === "female") return "Sister";
        if (p?.gender === "male") return "Brother";
        return "Sibling";
      }
      // grandparents
      const myParents = parentsMap.get(selfId) || new Set();
      for (const par of myParents) {
        if (parentsMap.get(par)?.has(targetId)) {
          const p = personsById.get(targetId);
          if (p?.gender === "female") return "Grandmother";
          if (p?.gender === "male") return "Grandfather";
          return "Grandparent";
        }
      }
      // grandchildren
      const myChildren = childrenMap.get(selfId) || new Set();
      for (const ch of myChildren) {
        if (childrenMap.get(ch)?.has(targetId)) {
          const p = personsById.get(targetId);
          if (p?.gender === "female") return "Granddaughter";
          if (p?.gender === "male") return "Grandson";
          return "Grandchild";
        }
      }
      if (extraTypes.get("cousin")?.has(`cousin|${selfId}|${targetId}`) || extraTypes.get("cousin")?.has(`cousin|${targetId}|${selfId}`)) return "Cousin";
      if (extraTypes.get("guardian")?.has(`guardian|${selfId}|${targetId}`) || extraTypes.get("guardian")?.has(`guardian|${targetId}|${selfId}`)) return "Guardian";
      if (extraTypes.get("adoptive_parent")?.has(`adoptive_parent|${targetId}|${selfId}`)) return "Adoptive Parent";
      if (extraTypes.get("adoptive_parent")?.has(`adoptive_parent|${selfId}|${targetId}`)) return "Adopted Child";
      return inferGenericRelation(selfId, targetId);
    }

    function inferGenericRelation(a: string, b: string): string {
      const q: string[] = [a];
      const dist = new Map<string, number>([[a, 0]]);
      while (q.length) {
        const cur = q.shift()!;
        const d = dist.get(cur)!;
        if (cur === b) break;
        const neighbors = new Set<string>();
        (parentsMap.get(cur) || new Set()).forEach((n) => neighbors.add(n));
        (childrenMap.get(cur) || new Set()).forEach((n) => neighbors.add(n));
        (spousesMap.get(cur) || new Set()).forEach((n) => neighbors.add(n));
        (siblingMap.get(cur) || new Set()).forEach((n) => neighbors.add(n));
        for (const nb of neighbors) {
          if (!dist.has(nb)) {
            dist.set(nb, d + 1);
            q.push(nb);
          }
        }
      }
      const distance = dist.get(b);
      if (distance === undefined) return "Relative";
      if (distance === 1) return "Relative";
      if (distance === 2) return "Close relative";
      return "Distant relative";
    }

    // utility: color by gender
    function colorForGender(p?: Person) {
      if (!p || !p.gender) return "#f0f0f0"; // unknown
      if (p.gender.toLowerCase() === "male") return "#cfe3ff"; // light blue
      if (p.gender.toLowerCase() === "female") return "#ffe6f0"; // light pink
      return "#f0f0f0";
    }

    // Draw defs
    svg.append("defs");

    // groups
    const g = svg
      .attr("width", width)
      .attr("height", height)
      .attr("viewBox", `0 0 ${width} ${height}`)
      .style("font-family", 'Arial, Helvetica, sans-serif')
      .append("g")
      .attr("class", "container");

    const linkG = g.append("g").attr("class", "links");
    const marriageG = g.append("g").attr("class", "marriages");
    const nodeG = g.append("g").attr("class", "nodes");

    // links
    (data.relationships || []).forEach((r) => {
      if (r.type === "parent") {
        const a = nodeById.get(r.from);
        const b = nodeById.get(r.to);
        if (!a || !b) return;
        const path = d3.path();
        const startX = a.x;
        const startY = a.y + NODE_HEIGHT / 2;
        const endX = b.x;
        const endY = b.y - NODE_HEIGHT / 2;
        const midY = (startY + endY) / 2;
        path.moveTo(startX, startY);
        path.bezierCurveTo(startX, midY, endX, midY, endX, endY);
        linkG
          .append("path")
          .attr("d", path.toString())
          .attr("fill", "none")
          .attr("stroke", "#888")
          .attr("stroke-width", 1.2);
      } else if (r.type === "spouse") {
        const a = nodeById.get(r.from);
        const b = nodeById.get(r.to);
        if (!a || !b) return;
        marriageG
          .append("line")
          .attr("x1", a.x + NODE_WIDTH / 2)
          .attr("y1", a.y)
          .attr("x2", b.x - NODE_WIDTH / 2)
          .attr("y2", b.y)
          .attr("stroke", "#666")
          .attr("stroke-width", 1.6)
          .attr("stroke-dasharray", "4 2");
      }
    });

    // nodes: only name + relation
    const node = nodeG
      .selectAll("g.node")
      .data(nodes, (d: any) => d.id)
      .enter()
      .append("g")
      .attr("class", "node")
      .attr("transform", (d) => `translate(${d.x - NODE_WIDTH / 2}, ${d.y - NODE_HEIGHT / 2})`);

    node
      .append("rect")
      .attr("width", NODE_WIDTH)
      .attr("height", NODE_HEIGHT)
      .attr("rx", 8)
      .attr("ry", 8)
      .attr("fill", (d: any) => colorForGender(personsById.get(d.id)))
      .attr("stroke", (d: any) => (d.id === selfId ? "#f39c12" : "#c8c8c8"))
      .attr("stroke-width", (d: any) => (d.id === selfId ? 2.2 : 1));

    node.each(function (d: any) {
      const group = d3.select(this as SVGGElement);
      const p = personsById.get(d.id)!;
      const relation = getRelationLabel(d.id);

      group
        .append("text")
        .attr("x", 12)
        .attr("y", 20)
        .attr("font-size", 13)
        .attr("font-weight", 600)
        .attr("fill", "#111")
        .text(p.name)
        .call(wrap, NODE_WIDTH - 24, 1);

      group
        .append("text")
        .attr("x", 12)
        .attr("y", 40)
        .attr("font-size", 12)
        .attr("fill", "#333")
        .text(relation)
        .call(wrap, NODE_WIDTH - 24, 1);

      if (d.id === selfId) {
        group
          .append("rect")
          .attr("x", NODE_WIDTH - 64)
          .attr("y", 8)
          .attr("width", 56)
          .attr("height", 20)
          .attr("rx", 10)
          .attr("fill", "#f39c12")
          .attr("opacity", 0.95);

        group
          .append("text")
          .attr("x", NODE_WIDTH - 36)
          .attr("y", 8 + 14)
          .attr("text-anchor", "middle")
          .attr("font-size", 11)
          .attr("fill", "#fff")
          .text("You");
      }
    });

    // tooltip: show relation and short details on hover
    const tooltip = d3
      .select(containerRef.current!)
      .append("div")
      .attr("class", "ft-tooltip")
      .style("position", "absolute")
      .style("pointer-events", "none")
      .style("background", "rgba(0,0,0,0.85)")
      .style("color", "#fff")
      .style("padding", "8px 10px")
      .style("border-radius", "6px")
      .style("font-size", "12px")
      .style("display", "none");

    node
      .on("mouseover", function (event: any, d: any) {
        const p = personsById.get(d.id)!;
        const relation = getRelationLabel(d.id);
        tooltip.style("display", "block");
        tooltip.html(
          `<div style=\"font-weight:600; margin-bottom:6px;\">${p.name} — ${relation}</div><div>${p.occupation || ''} ${p.place ? '• ' + p.place : ''}</div><div>Age: ${p.age || 'NA'} ${p.isAlive === false ? '(deceased)' : ''}</div>`
        );
      })
      .on("mousemove", function (event: any) {
        tooltip.style("left", event.pageX + 12 + "px").style("top", event.pageY + 12 + "px");
      })
      .on("mouseout", function () {
        tooltip.style("display", "none");
      });

    // zoom & pan
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.2, 2])
      .on("zoom", (event) => {
        g.attr("transform", event.transform.toString());
      });

    svg.call(zoom as any);

    // center on self
    const selfNodePos = nodeById.get(selfId)!;
    const initialTransform = d3.zoomIdentity.translate(width / 2 - selfNodePos.x, height / 2 - selfNodePos.y);
    svg.transition().duration(600).call((zoom as any).transform, initialTransform);

    // text wrap helper
    function wrap(text: any, width: number, maxLines = 3) {
      text.each(function () {
        const textEl = d3.select(this);
        const words = textEl.text().split(/\s+/).reverse();
        let word;
        let line: string[] = [];
        let lineNumber = 0;
        const lineHeight = 14; // px
        const x = textEl.attr("x");
        const y = textEl.attr("y");
        let tspan = textEl.text("").append("tspan").attr("x", x).attr("y", y).attr("dy", 0 + "px");
        while ((word = words.pop())) {
          line.push(word);
          tspan.text(line.join(" "));
          if ((tspan.node() as SVGTextContentElement).getComputedTextLength() > width) {
            line.pop();
            tspan.text(line.join(" "));
            line = [word];
            lineNumber++;
            if (lineNumber >= maxLines) {
              tspan.text(tspan.text().trim() + "…");
              break;
            }
            tspan = textEl
              .append("tspan")
              .attr("x", x)
              .attr("y", y)
              .attr("dy", lineNumber * lineHeight + "px")
              .text(word);
          }
        }
      });
    }

    // cleanup
    return () => {
      tooltip.remove();
    };
  }, [data, width, height]);

  return (
    <div ref={containerRef} style={{ width, height, position: "relative" }}>
      <svg ref={svgRef} />
      <style>{`.ft-tooltip { box-shadow: 0 6px 20px rgba(0,0,0,0.2); }`}</style>
    </div>
  );
}

// ------------------------
// This component now displays only name + relation on every node and colors nodes by gender.
// Ask review: it matches your request: no extra details on node, hover reveals short tooltip, male/female coloring applied.
// ------------------------
