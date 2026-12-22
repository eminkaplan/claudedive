// UI Automation snapshots rendered as condensed, indexed text with diffs between snapshots.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Windows.Automation;

namespace ClaudeDive
{
    class Node
    {
        public AutomationElement El;
        public List<Node> Kids = new List<Node>();
    }

    class Rendered
    {
        public int Index;
        public int Depth;
        public int Parent = -1; // position in rendered list
        public string Line;     // content without indentation
        public bool Match;
    }

    class WindowSession
    {
        public Dictionary<string, int> IndexByKey = new Dictionary<string, int>();
        public Dictionary<int, AutomationElement> Elements = new Dictionary<int, AutomationElement>();
        public Dictionary<int, string> LastLines;
        public int NextIndex = 1;
    }

    static class Tree
    {
        static readonly Dictionary<long, WindowSession> Sessions = new Dictionary<long, WindowSession>();

        public static WindowSession Session(long hwnd)
        {
            WindowSession s;
            if (!Sessions.TryGetValue(hwnd, out s)) { s = new WindowSession(); Sessions[hwnd] = s; }
            return s;
        }

        public static AutomationElement Element(long hwnd, int index)
        {
            WindowSession s;
            AutomationElement el;
            if (!Sessions.TryGetValue(hwnd, out s) || !s.Elements.TryGetValue(index, out el))
                throw new Exception("element [" + index + "] is not in the latest state of window " + hwnd + "; call get_window_state first");
            return el;
        }

        static readonly AutomationProperty[] Props = {
            AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.AutomationIdProperty,
            AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty, AutomationElement.HasKeyboardFocusProperty,
            AutomationElement.IsOffscreenProperty, AutomationElement.IsPasswordProperty, AutomationElement.RuntimeIdProperty,
            AutomationElement.IsInvokePatternAvailableProperty, AutomationElement.IsValuePatternAvailableProperty,
            AutomationElement.IsTogglePatternAvailableProperty, AutomationElement.IsExpandCollapsePatternAvailableProperty,
            AutomationElement.IsSelectionItemPatternAvailableProperty,
            ValuePattern.ValueProperty, ValuePattern.IsReadOnlyProperty, TogglePattern.ToggleStateProperty,
            ExpandCollapsePattern.ExpandCollapseStateProperty, SelectionItemPattern.IsSelectedProperty
        };

        static CacheRequest Request(TreeScope scope)
        {
            var cr = new CacheRequest();
            cr.TreeScope = scope;
            cr.TreeFilter = Automation.ControlViewCondition;
            cr.AutomationElementMode = AutomationElementMode.Full;
            foreach (var p in Props) cr.Add(p);
            return cr;
        }

        // One cross-process round trip for the whole subtree; falls back to a per-node walk.
        static Node Snapshot(IntPtr hwnd, int nodeBudget)
        {
            AutomationElement root = AutomationElement.FromHandle(hwnd);
            try
            {
                AutomationElement cached = root.GetUpdatedCache(Request(TreeScope.Subtree));
                return FromCache(cached);
            }
            catch (Exception)
            {
                var cr = Request(TreeScope.Element);
                var top = new Node { El = root.GetUpdatedCache(cr) };
                int budget = nodeBudget * 3;
                Walk(top, cr, ref budget, 0);
                return top;
            }
        }

        static Node FromCache(AutomationElement el)
        {
            var n = new Node { El = el };
            AutomationElementCollection kids = null;
            try { kids = el.CachedChildren; } catch (InvalidOperationException) { }
            if (kids != null) foreach (AutomationElement k in kids) n.Kids.Add(FromCache(k));
            return n;
        }

        static void Walk(Node n, CacheRequest cr, ref int budget, int depth)
        {
            if (depth > 60) return;
            var walker = TreeWalker.ControlViewWalker;
            AutomationElement child = null;
            try { child = walker.GetFirstChild(n.El, cr); } catch (Exception) { }
            while (child != null && budget-- > 0)
            {
                var c = new Node { El = child };
                n.Kids.Add(c);
                Walk(c, cr, ref budget, depth + 1);
                try { child = walker.GetNextSibling(child, cr); } catch (Exception) { child = null; }
            }
        }

        static object Get(AutomationElement el, AutomationProperty p)
        {
            try
            {
                object v = el.GetCachedPropertyValue(p, true);
                return v == AutomationElement.NotSupported ? null : v;
            }
            catch (Exception) { return null; }
        }

        static string Str(AutomationElement el, AutomationProperty p) { var v = Get(el, p) as string; return v ?? ""; }
        static bool Bool(AutomationElement el, AutomationProperty p) { var v = Get(el, p); return v is bool && (bool)v; }

        public static string Clean(string s, int max)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length);
            bool space = false;
            foreach (char c in s)
            {
                if (char.IsWhiteSpace(c) || char.IsControl(c)) { if (!space && sb.Length > 0) sb.Append(' '); space = true; }
                else { sb.Append(c == '"' ? '\'' : c); space = false; }
            }
            string r = sb.ToString().Trim();
            return r.Length > max ? r.Substring(0, max) + "…" : r;
        }

        static string Role(AutomationElement el)
        {
            var ct = Get(el, AutomationElement.ControlTypeProperty) as ControlType;
            if (ct == null) return "element";
            string n = ct.ProgrammaticName;
            int dot = n.LastIndexOf('.');
            return (dot >= 0 ? n.Substring(dot + 1) : n).ToLowerInvariant();
        }

        static readonly HashSet<string> InteractiveRoles = new HashSet<string> {
            "button", "checkbox", "combobox", "edit", "hyperlink", "listitem", "menuitem", "radiobutton", "slider",
            "spinner", "splitbutton", "tabitem", "treeitem", "document", "dataitem", "scrollbar", "menubar", "tab"
        };

        static string Key(AutomationElement el, string role, string name)
        {
            var rid = Get(el, AutomationElement.RuntimeIdProperty) as int[];
            if (rid != null && rid.Length > 0) return string.Join(".", rid);
            return role + "|" + name + "|" + Str(el, AutomationElement.AutomationIdProperty);
        }

        class RenderCtx
        {
            public WindowSession S;
            public List<Rendered> Out = new List<Rendered>();
            public Dictionary<int, AutomationElement> Els = new Dictionary<int, AutomationElement>();
            public bool Offscreen;
            public int Total;
            public string Focused;
            public int FocusedIndex = -1;
        }

        static void Render(Node n, int depth, int parentPos, string parentName, RenderCtx ctx)
        {
            var el = n.El;
            string role = Role(el);
            string name = Clean(Str(el, AutomationElement.NameProperty), 120);
            bool offscreen = Bool(el, AutomationElement.IsOffscreenProperty);
            bool hasValue = Bool(el, AutomationElement.IsValuePatternAvailableProperty);
            bool password = Bool(el, AutomationElement.IsPasswordProperty);
            string value = hasValue && !password ? Clean(Str(el, ValuePattern.ValueProperty), 200) : "";
            bool actionable = Bool(el, AutomationElement.IsInvokePatternAvailableProperty) || Bool(el, AutomationElement.IsTogglePatternAvailableProperty)
                || Bool(el, AutomationElement.IsExpandCollapsePatternAvailableProperty) || Bool(el, AutomationElement.IsSelectionItemPatternAvailableProperty);

            bool interesting = name.Length > 0 || value.Length > 0 || actionable || hasValue || InteractiveRoles.Contains(role);
            if (role == "text" && name == parentName) interesting = false; // link "X" > text "X"
            if (offscreen && !ctx.Offscreen) interesting = false;

            int myPos = parentPos;
            int childDepth = depth;
            string myName = parentName;
            if (interesting)
            {
                ctx.Total++;
                var sb = new StringBuilder(role);
                if (name.Length > 0) sb.Append(" \"").Append(name).Append('"');
                else
                {
                    string aid = Clean(Str(el, AutomationElement.AutomationIdProperty), 60);
                    if (aid.Length > 0) sb.Append(" #").Append(aid);
                }
                if (value.Length > 0 && value != name) sb.Append(" value=\"").Append(value).Append('"');
                var states = new List<string>();
                if (Bool(el, AutomationElement.HasKeyboardFocusProperty)) states.Add("focused");
                var enabled = Get(el, AutomationElement.IsEnabledProperty);
                if (enabled is bool && !(bool)enabled) states.Add("disabled");
                var toggle = Get(el, TogglePattern.ToggleStateProperty);
                if (toggle is ToggleState) states.Add((ToggleState)toggle == ToggleState.On ? "checked" : (ToggleState)toggle == ToggleState.Off ? "unchecked" : "mixed");
                var ec = Get(el, ExpandCollapsePattern.ExpandCollapseStateProperty);
                if (ec is ExpandCollapseState && (ExpandCollapseState)ec != ExpandCollapseState.LeafNode)
                    states.Add((ExpandCollapseState)ec == ExpandCollapseState.Collapsed ? "collapsed" : "expanded");
                if (Bool(el, SelectionItemPattern.IsSelectedProperty)) states.Add("selected");
                if (password) states.Add("password");
                if (hasValue && Bool(el, ValuePattern.IsReadOnlyProperty) && (role == "edit" || role == "combobox")) states.Add("readonly");
                if (offscreen) states.Add("offscreen");
                if (states.Count > 0) sb.Append(" {").Append(string.Join(",", states)).Append('}');

                string key = Key(el, role, name);
                int index;
                if (!ctx.S.IndexByKey.TryGetValue(key, out index)) { index = ctx.S.NextIndex++; ctx.S.IndexByKey[key] = index; }
                // Duplicate runtime ids are rare but possible; never reuse an index within one snapshot.
                if (ctx.Els.ContainsKey(index)) { index = ctx.S.NextIndex++; }
                ctx.Els[index] = el;
                var r = new Rendered { Index = index, Depth = depth, Parent = parentPos, Line = sb.ToString() };
                ctx.Out.Add(r);
                if (states.Contains("focused")) { ctx.Focused = "[" + index + "] " + r.Line; ctx.FocusedIndex = index; }
                myPos = ctx.Out.Count - 1;
                childDepth = depth + 1;
                myName = name;
            }
            foreach (var k in n.Kids) Render(k, childDepth, myPos, myName, ctx);
        }

        public static Dictionary<string, object> State(IntPtr hwnd, string mode, string query, int maxNodes, bool includeOffscreen)
        {
            long key = hwnd.ToInt64();
            var s = Session(key);
            Node root = Snapshot(hwnd, maxNodes);
            var ctx = new RenderCtx { S = s, Offscreen = includeOffscreen };
            Render(root, 0, -1, "", ctx);

            var list = ctx.Out;
            if (!string.IsNullOrEmpty(query))
            {
                string q = query.ToLowerInvariant();
                foreach (var r in list)
                {
                    if (r.Line.ToLowerInvariant().Contains(q))
                    {
                        r.Match = true;
                        for (int p = r.Parent; p >= 0 && !list[p].Match; p = list[p].Parent) list[p].Match = true;
                    }
                }
                list = list.Where(r => r.Match).ToList();
                foreach (var r in list) s.Elements[r.Index] = ctx.Els[r.Index];
                // The focused element is always shown in the header, so it must stay addressable too.
                if (ctx.FocusedIndex >= 0) s.Elements[ctx.FocusedIndex] = ctx.Els[ctx.FocusedIndex];
            }
            else
            {
                s.Elements = ctx.Els;
            }

            var lines = new Dictionary<int, string>();
            foreach (var r in list) lines[r.Index] = r.Line;

            string usedMode = "full";
            var text = new StringBuilder();
            if (string.IsNullOrEmpty(query) && mode != "full" && s.LastLines != null)
            {
                var added = list.Where(r => !s.LastLines.ContainsKey(r.Index)).ToList();
                var changed = list.Where(r => s.LastLines.ContainsKey(r.Index) && s.LastLines[r.Index] != r.Line).ToList();
                var removed = s.LastLines.Where(kv => !lines.ContainsKey(kv.Key)).ToList();
                int delta = added.Count + changed.Count + removed.Count;
                if (mode == "diff" || delta <= Math.Max(8, list.Count / 2))
                {
                    usedMode = "diff";
                    if (delta == 0) text.AppendLine("(no change since the previous state)");
                    int shown = 0;
                    foreach (var r in added) { if (shown++ >= maxNodes) break; text.Append("+ [").Append(r.Index).Append("] ").AppendLine(r.Line); }
                    foreach (var r in changed) { if (shown++ >= maxNodes) break; text.Append("~ [").Append(r.Index).Append("] ").AppendLine(r.Line); }
                    foreach (var kv in removed) { if (shown++ >= maxNodes) break; text.Append("- [").Append(kv.Key).Append("] ").AppendLine(kv.Value); }
                    if (shown > maxNodes) text.AppendLine("… diff truncated; call get_window_state with mode=\"full\" or a query");
                }
            }
            if (usedMode == "full")
            {
                int n = 0;
                foreach (var r in list)
                {
                    if (n++ >= maxNodes) { text.Append("… ").Append(list.Count - maxNodes).AppendLine(" more elements not shown; use query or a larger max_nodes"); break; }
                    text.Append(' ', r.Depth * 2).Append('[').Append(r.Index).Append("] ").AppendLine(r.Line);
                }
            }
            if (string.IsNullOrEmpty(query)) s.LastLines = lines;

            var res = new Dictionary<string, object>();
            res["mode"] = usedMode;
            res["elements"] = list.Count;
            res["focused"] = ctx.Focused;
            res["tree"] = text.ToString();
            return res;
        }
    }
}
