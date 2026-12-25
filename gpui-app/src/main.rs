use blueprint_studio_gpui::{
    Column, Group, Node, RELATIONSHIP_TYPES, Relationship, Workspace, export_yaml, import_yaml,
    rename_node,
};
use gpui::{
    App, Application, Bounds, Context, Div, ElementId, FocusHandle, KeyDownEvent, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, PathBuilder, Pixels, Render, ScrollWheelEvent,
    SharedString, Stateful, TitlebarOptions, Window, WindowBounds, WindowOptions, canvas, div,
    point, prelude::*, px, rgb, size,
};
use std::{
    cell::Cell,
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    rc::Rc,
};

const CANVAS_NODE_WIDTH: f32 = 270.0;
const MINIMAP_PANEL_WIDTH: f32 = 200.0;
const MINIMAP_PANEL_HEIGHT: f32 = 140.0;
const MINIMAP_MAP_WIDTH: f32 = 184.0;
const MINIMAP_MAP_HEIGHT: f32 = 106.0;
const COLUMN_TYPES: &[&str] = &[
    "id",
    "uuid",
    "ulid",
    "increments",
    "bigIncrements",
    "mediumIncrements",
    "smallIncrements",
    "tinyIncrements",
    "string",
    "char",
    "text",
    "mediumText",
    "longText",
    "fullText",
    "integer",
    "bigInteger",
    "mediumInteger",
    "smallInteger",
    "tinyInteger",
    "unsignedInteger",
    "unsignedBigInteger",
    "unsignedMediumInteger",
    "unsignedSmallInteger",
    "unsignedTinyInteger",
    "decimal",
    "unsignedDecimal",
    "float",
    "double",
    "year",
    "date",
    "dateTime",
    "dateTimeTz",
    "timestamp",
    "timestampTz",
    "time",
    "timeTz",
    "geography",
    "geometry",
    "geometryCollection",
    "lineString",
    "multiLineString",
    "multiPoint",
    "multiPolygon",
    "point",
    "polygon",
    "boolean",
    "enum",
    "set",
    "json",
    "jsonb",
    "binary",
    "ipAddress",
    "macAddress",
    "rememberToken",
    "morphs",
    "uuidMorphs",
    "nullableMorphs",
    "nullableUuidMorphs",
    "nullableTimestamps",
    "timestamps",
    "timestampsTz",
    "softDeletes",
    "softDeletesTz",
];
const PRIMARY_KEY_OPTIONS: &[(&str, &str)] = &[
    ("default", "Default bigIncrements id"),
    ("increments", "increments primary"),
    ("uuid", "uuid primary"),
    ("ulid", "ulid primary"),
    ("none", "No primary key"),
];
const CONTROLLER_KINDS: &[(&str, &str)] = &[
    ("web", "Web resource"),
    ("api", "API resource"),
    ("invokable", "Invokable"),
    ("custom", "Custom methods"),
];
const WEB_ACTIONS: &[&str] = &[
    "index", "create", "store", "show", "edit", "update", "destroy",
];
const API_ACTIONS: &[&str] = &[
    "api.index",
    "api.store",
    "api.show",
    "api.update",
    "api.destroy",
];
const HISTORY_LIMIT: usize = 100;
const STATEMENT_TYPES: &[&str] = &[
    "query", "render", "inertia", "redirect", "respond", "validate", "find", "save", "update",
    "delete", "flash", "store", "resource", "dispatch", "fire", "send", "notify",
];
#[derive(Clone)]
enum CanvasGesture {
    Pan {
        last_x: f32,
        last_y: f32,
    },
    MoveNodes {
        ids: Vec<String>,
        last_x: f32,
        last_y: f32,
        changed: bool,
    },
    Connect {
        source_id: String,
        cursor_x: f32,
        cursor_y: f32,
    },
}

#[derive(Clone, Copy)]
struct MinimapLayout {
    world_left: f32,
    world_top: f32,
    world_width: f32,
    world_height: f32,
    scale: f32,
    content_left: f32,
    content_top: f32,
}

impl MinimapLayout {
    fn new(nodes: &[Node]) -> Option<Self> {
        if nodes.is_empty() {
            return None;
        }
        let left = nodes
            .iter()
            .map(|node| node.position.x as f32)
            .fold(f32::INFINITY, f32::min);
        let top = nodes
            .iter()
            .map(|node| node.position.y as f32)
            .fold(f32::INFINITY, f32::min);
        let right = nodes
            .iter()
            .map(|node| node.position.x as f32 + CANVAS_NODE_WIDTH)
            .fold(f32::NEG_INFINITY, f32::max);
        let bottom = nodes
            .iter()
            .map(|node| node.position.y as f32 + canvas_node_height(node))
            .fold(f32::NEG_INFINITY, f32::max);
        let world_left = left - 24.0;
        let world_top = top - 24.0;
        let world_width = (right - left + 48.0).max(1.0);
        let world_height = (bottom - top + 48.0).max(1.0);
        let scale = (MINIMAP_MAP_WIDTH / world_width).min(MINIMAP_MAP_HEIGHT / world_height);

        Some(Self {
            world_left,
            world_top,
            world_width,
            world_height,
            scale,
            content_left: (MINIMAP_MAP_WIDTH - world_width * scale) / 2.0,
            content_top: (MINIMAP_MAP_HEIGHT - world_height * scale) / 2.0,
        })
    }

    fn project(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.content_left + (x - self.world_left) * self.scale,
            self.content_top + (y - self.world_top) * self.scale,
        )
    }

    fn graph_position(&self, map_x: f32, map_y: f32) -> (f32, f32) {
        let map_x = map_x.clamp(
            self.content_left,
            self.content_left + self.world_width * self.scale,
        );
        let map_y = map_y.clamp(
            self.content_top,
            self.content_top + self.world_height * self.scale,
        );
        (
            self.world_left + (map_x - self.content_left) / self.scale,
            self.world_top + (map_y - self.content_top) / self.scale,
        )
    }

    fn viewport_rect(
        &self,
        canvas_offset: (f32, f32),
        canvas_zoom: f32,
        canvas_size: (f32, f32),
    ) -> (f32, f32, f32, f32) {
        let left = -canvas_offset.0 / canvas_zoom;
        let top = -canvas_offset.1 / canvas_zoom;
        let right = left + canvas_size.0 / canvas_zoom;
        let bottom = top + canvas_size.1 / canvas_zoom;
        let (left, top) = self.project(left, top);
        let (right, bottom) = self.project(right, bottom);
        let left = left.clamp(0.0, MINIMAP_MAP_WIDTH);
        let top = top.clamp(0.0, MINIMAP_MAP_HEIGHT);
        let right = right.clamp(0.0, MINIMAP_MAP_WIDTH);
        let bottom = bottom.clamp(0.0, MINIMAP_MAP_HEIGHT);
        let rect_left = left.min(right).min(MINIMAP_MAP_WIDTH - 2.0);
        let rect_top = top.min(bottom).min(MINIMAP_MAP_HEIGHT - 2.0);
        let rect_right = right.max(left).max(rect_left + 2.0).min(MINIMAP_MAP_WIDTH);
        let rect_bottom = bottom.max(top).max(rect_top + 2.0).min(MINIMAP_MAP_HEIGHT);
        (
            rect_left,
            rect_top,
            rect_right - rect_left,
            rect_bottom - rect_top,
        )
    }
}

#[derive(Clone)]
enum EditTarget {
    ProjectName,
    NodeName(String),
    GroupName(String),
    GroupClass(String),
    ColumnName(String, String),
    ColumnDefinition(String, String),
    ColumnAttributes(String, String),
    ColumnDefault(String, String),
    ColumnComment(String, String),
    ColumnExtras(String, String),
    RelationshipTarget(String, String),
    DefinitionText(String, Vec<String>),
    DefinitionYaml(String, String),
    ControllerStatementValue(String, String, String),
    ControllerMethodName(String, String),
}

#[derive(Clone, PartialEq, Eq)]
enum SelectionMenu {
    ColumnType(String, String),
    ModelPrimaryKey(String),
    ControllerKind(String),
    RelationshipType(String, String),
    RelationshipTarget(String, String),
    ControllerModel(String),
    ControllerStatementType(String, String, String),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ToolbarMenu {
    File,
    Edit,
    Add,
    Selection,
    View,
}

#[derive(Default)]
struct ColumnDefinitionParts {
    kind: String,
    attributes: String,
    nullable: bool,
    unique: bool,
    index: bool,
    unsigned: bool,
    primary: bool,
    use_current: bool,
    default: Option<String>,
    comment: Option<String>,
    extras: Vec<String>,
}

struct WorkspaceHistory {
    current: Workspace,
    undo: Vec<Workspace>,
    redo: Vec<Workspace>,
}

impl WorkspaceHistory {
    fn new(workspace: Workspace) -> Self {
        Self {
            current: workspace,
            undo: Vec::new(),
            redo: Vec::new(),
        }
    }

    fn record(&mut self, workspace: &Workspace) {
        if self.current == *workspace {
            return;
        }
        let previous = std::mem::replace(&mut self.current, workspace.clone());
        self.push_undo(previous);
        self.redo.clear();
    }

    fn undo(&mut self, workspace: &mut Workspace) -> bool {
        let Some(previous) = self.undo.pop() else {
            return false;
        };
        self.push_redo(std::mem::replace(workspace, previous));
        self.current = workspace.clone();
        true
    }

    fn redo(&mut self, workspace: &mut Workspace) -> bool {
        let Some(next) = self.redo.pop() else {
            return false;
        };
        self.push_undo(std::mem::replace(workspace, next));
        self.current = workspace.clone();
        true
    }

    fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    fn push_undo(&mut self, workspace: Workspace) {
        self.undo.push(workspace);
        if self.undo.len() > HISTORY_LIMIT {
            self.undo.remove(0);
        }
    }

    fn push_redo(&mut self, workspace: Workspace) {
        self.redo.push(workspace);
        if self.redo.len() > HISTORY_LIMIT {
            self.redo.remove(0);
        }
    }
}

struct Studio {
    workspace: Workspace,
    history: WorkspaceHistory,
    selected_ids: HashSet<String>,
    active_group: Option<String>,
    multi_select: bool,
    editing: Option<EditTarget>,
    input_buffer: String,
    input_focus: FocusHandle,
    selection_menu: Option<SelectionMenu>,
    toolbar_menu: Option<ToolbarMenu>,
    status: String,
    show_yaml: bool,
    canvas_metrics: Rc<Cell<(f32, f32, f32, f32)>>,
    minimap_metrics: Rc<Cell<(f32, f32, f32, f32)>>,
    canvas_offset: (f32, f32),
    canvas_zoom: f32,
    canvas_gesture: Option<CanvasGesture>,
}

impl Studio {
    fn new(cx: &mut Context<Self>) -> Self {
        let (workspace, status) = match load_workspace() {
            Ok(Some(workspace)) => (workspace, "Espacio de trabajo local restaurado.".into()),
            Ok(None) => (starter_workspace(), "Listo.".into()),
            Err(error) => (
                starter_workspace(),
                format!("No se pudo restaurar el espacio local: {error}"),
            ),
        };
        let history = WorkspaceHistory::new(workspace.clone());
        Self {
            workspace,
            history,
            selected_ids: HashSet::new(),
            active_group: None,
            multi_select: false,
            editing: None,
            input_buffer: String::new(),
            input_focus: cx.focus_handle(),
            selection_menu: None,
            toolbar_menu: None,
            status,
            show_yaml: false,
            canvas_metrics: Rc::new(Cell::new((0.0, 0.0, 0.0, 0.0))),
            minimap_metrics: Rc::new(Cell::new((0.0, 0.0, 0.0, 0.0))),
            canvas_offset: (24.0, 20.0),
            canvas_zoom: 0.5,
            canvas_gesture: None,
        }
    }

    fn visible_canvas_nodes(&self) -> Vec<&Node> {
        let groups = self.workspace.groups();
        self.workspace
            .nodes
            .iter()
            .filter(|node| {
                self.active_group.as_ref().is_none_or(|group_id| {
                    node.data.group_id.as_ref() == Some(group_id)
                        || groups.iter().any(|group| {
                            &group.id == group_id && node.data.group.as_deref() == Some(&group.name)
                        })
                })
            })
            .collect()
    }

    fn canvas_local_position(&self, position: gpui::Point<Pixels>) -> (f32, f32) {
        let (origin_x, origin_y, _, _) = self.canvas_metrics.get();
        (
            f32::from(position.x) - origin_x,
            f32::from(position.y) - origin_y,
        )
    }

    fn canvas_graph_position(&self, position: gpui::Point<Pixels>) -> (f32, f32) {
        let (x, y) = self.canvas_local_position(position);
        (
            (x - self.canvas_offset.0) / self.canvas_zoom,
            (y - self.canvas_offset.1) / self.canvas_zoom,
        )
    }

    fn canvas_node_at(&self, x: f32, y: f32) -> Option<&Node> {
        self.visible_canvas_nodes().into_iter().rev().find(|node| {
            let left = node.position.x as f32;
            let top = node.position.y as f32;
            x >= left
                && x <= left + CANVAS_NODE_WIDTH
                && y >= top
                && y <= top + canvas_node_height(node)
        })
    }

    fn canvas_handle_at(&self, x: f32, y: f32) -> Option<String> {
        self.visible_canvas_nodes()
            .into_iter()
            .rev()
            .find(|node| {
                let left = node.position.x as f32;
                let middle_y = node.position.y as f32 + canvas_node_height(node) / 2.0;
                (y - middle_y).abs() <= 13.0
                    && ((x - left).abs() <= 13.0 || (x - left - CANVAS_NODE_WIDTH).abs() <= 13.0)
            })
            .map(|node| node.id.clone())
    }

    fn begin_canvas_gesture(&mut self, event: &MouseDownEvent, cx: &mut Context<Self>) {
        let (x, y) = self.canvas_local_position(event.position);
        if event.button == MouseButton::Middle || event.button == MouseButton::Right {
            self.canvas_gesture = Some(CanvasGesture::Pan {
                last_x: x,
                last_y: y,
            });
            return;
        }
        if event.button != MouseButton::Left {
            return;
        }

        let (graph_x, graph_y) = self.canvas_graph_position(event.position);
        let toggle_selection =
            event.modifiers.shift || event.modifiers.control || event.modifiers.platform;
        if let Some(source_id) = self.canvas_handle_at(graph_x, graph_y) {
            self.select_canvas_node(&source_id, toggle_selection);
            self.canvas_gesture = Some(CanvasGesture::Connect {
                source_id,
                cursor_x: graph_x,
                cursor_y: graph_y,
            });
            cx.notify();
            return;
        }

        if let Some(node) = self.canvas_node_at(graph_x, graph_y) {
            let node_id = node.id.clone();
            let group_id = node.data.group_id.clone().or_else(|| {
                node.data.group.as_ref().and_then(|name| {
                    self.workspace
                        .groups()
                        .into_iter()
                        .find(|group| &group.name == name)
                        .map(|group| group.id)
                })
            });
            if event.click_count > 1 {
                if group_id.is_some() {
                    self.active_group = group_id;
                    self.fit_canvas(cx);
                }
                cx.notify();
                return;
            }
            let was_selected = self.selected_ids.contains(&node_id);
            self.select_canvas_node(&node_id, toggle_selection);
            if toggle_selection {
                cx.notify();
                return;
            }
            let ids = if self.multi_select && was_selected {
                self.selected_ids.iter().cloned().collect()
            } else {
                vec![node_id]
            };
            self.canvas_gesture = Some(CanvasGesture::MoveNodes {
                ids,
                last_x: x,
                last_y: y,
                changed: false,
            });
            cx.notify();
            return;
        }

        if !self.multi_select {
            self.selected_ids.clear();
        }
        self.canvas_gesture = Some(CanvasGesture::Pan {
            last_x: x,
            last_y: y,
        });
        cx.notify();
    }

    fn select_canvas_node(&mut self, id: &str, toggle: bool) {
        update_canvas_selection(&mut self.selected_ids, id, self.multi_select, toggle);
    }

    fn move_canvas_pointer(&mut self, event: &MouseMoveEvent, cx: &mut Context<Self>) {
        if event.pressed_button.is_none() {
            return;
        }
        let (x, y) = self.canvas_local_position(event.position);
        let (graph_x, graph_y) = self.canvas_graph_position(event.position);
        let Some(gesture) = self.canvas_gesture.clone() else {
            return;
        };
        match gesture {
            CanvasGesture::Pan { last_x, last_y } => {
                self.canvas_offset.0 += x - last_x;
                self.canvas_offset.1 += y - last_y;
                self.canvas_gesture = Some(CanvasGesture::Pan {
                    last_x: x,
                    last_y: y,
                });
            }
            CanvasGesture::MoveNodes {
                ids,
                last_x,
                last_y,
                changed,
            } => {
                let dx = (x - last_x) / self.canvas_zoom;
                let dy = (y - last_y) / self.canvas_zoom;
                if dx != 0.0 || dy != 0.0 {
                    for node in &mut self.workspace.nodes {
                        if ids.contains(&node.id) {
                            node.position.x += f64::from(dx);
                            node.position.y += f64::from(dy);
                        }
                    }
                }
                self.canvas_gesture = Some(CanvasGesture::MoveNodes {
                    ids,
                    last_x: x,
                    last_y: y,
                    changed: changed || dx != 0.0 || dy != 0.0,
                });
            }
            CanvasGesture::Connect { source_id, .. } => {
                self.canvas_gesture = Some(CanvasGesture::Connect {
                    source_id,
                    cursor_x: graph_x,
                    cursor_y: graph_y,
                });
            }
        }
        cx.notify();
    }

    fn finish_canvas_gesture(&mut self, event: &MouseUpEvent, cx: &mut Context<Self>) {
        let Some(gesture) = self.canvas_gesture.take() else {
            return;
        };
        match gesture {
            CanvasGesture::MoveNodes { changed: true, .. } => {
                self.status = "Posición del nodo actualizada.".into();
                self.persist();
            }
            CanvasGesture::Connect { source_id, .. } => {
                let (x, y) = self.canvas_graph_position(event.position);
                let target_id = self.canvas_node_at(x, y).map(|target| target.id.clone());
                if let Some(target_id) = target_id
                    && target_id != source_id
                {
                    match self.workspace.connect_nodes(&source_id, &target_id) {
                        Ok(()) => {
                            self.status = "Conexión creada.".into();
                            self.persist();
                        }
                        Err(error) => self.status = error,
                    }
                }
            }
            _ => {}
        }
        cx.notify();
    }

    fn zoom_canvas_at(
        &mut self,
        position: gpui::Point<Pixels>,
        factor: f32,
        cx: &mut Context<Self>,
    ) {
        let (x, y) = self.canvas_local_position(position);
        self.zoom_canvas_at_local(x, y, factor);
        cx.notify();
    }

    fn zoom_canvas_at_local(&mut self, x: f32, y: f32, factor: f32) {
        let graph_x = (x - self.canvas_offset.0) / self.canvas_zoom;
        let graph_y = (y - self.canvas_offset.1) / self.canvas_zoom;
        self.canvas_zoom = (self.canvas_zoom * factor).clamp(0.25, 1.8);
        self.canvas_offset = (
            x - graph_x * self.canvas_zoom,
            y - graph_y * self.canvas_zoom,
        );
    }

    fn handle_canvas_scroll(&mut self, event: &ScrollWheelEvent, cx: &mut Context<Self>) {
        let delta = event.delta.pixel_delta(px(20.0));
        if delta.y != px(0.0) {
            self.zoom_canvas_at(
                event.position,
                if delta.y > px(0.0) { 1.1 } else { 1.0 / 1.1 },
                cx,
            );
        } else {
            self.canvas_offset.0 += f32::from(delta.x);
            self.canvas_offset.1 += f32::from(delta.y);
            cx.notify();
        }
    }

    fn fit_canvas(&mut self, cx: &mut Context<Self>) {
        let nodes = self.visible_canvas_nodes();
        if nodes.is_empty() {
            self.status = "No hay nodos visibles para ajustar.".into();
            cx.notify();
            return;
        }
        let (_, _, width, height) = self.canvas_metrics.get();
        if width <= 0.0 || height <= 0.0 {
            self.status = "El lienzo todavía no está listo.".into();
            cx.notify();
            return;
        }
        let left = nodes
            .iter()
            .map(|node| node.position.x as f32)
            .fold(f32::INFINITY, f32::min);
        let top = nodes
            .iter()
            .map(|node| node.position.y as f32)
            .fold(f32::INFINITY, f32::min);
        let right = nodes
            .iter()
            .map(|node| node.position.x as f32 + CANVAS_NODE_WIDTH)
            .fold(f32::NEG_INFINITY, f32::max);
        let bottom = nodes
            .iter()
            .map(|node| node.position.y as f32 + canvas_node_height(node))
            .fold(f32::NEG_INFINITY, f32::max);
        let world_width = (right - left).max(1.0);
        let world_height = (bottom - top).max(1.0);
        self.canvas_zoom = ((width - 48.0) / world_width)
            .min((height - 48.0) / world_height)
            .clamp(0.25, 1.8);
        self.canvas_offset = (
            (width - world_width * self.canvas_zoom) / 2.0 - left * self.canvas_zoom,
            (height - world_height * self.canvas_zoom) / 2.0 - top * self.canvas_zoom,
        );
        self.status = "Lienzo ajustado a los nodos.".into();
        cx.notify();
    }

    fn zoom_canvas_center(&mut self, factor: f32, cx: &mut Context<Self>) {
        let (_, _, width, height) = self.canvas_metrics.get();
        self.zoom_canvas_at_local(width / 2.0, height / 2.0, factor);
        cx.notify();
    }

    fn center_canvas_on_graph(&mut self, graph_x: f32, graph_y: f32) {
        let (_, _, width, height) = self.canvas_metrics.get();
        self.canvas_offset = (
            width / 2.0 - graph_x * self.canvas_zoom,
            height / 2.0 - graph_y * self.canvas_zoom,
        );
    }

    fn start_edit(
        &mut self,
        target: EditTarget,
        current: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.editing = Some(target);
        self.input_buffer = current;
        self.status = "Editando: Enter guarda · Esc cancela".into();
        window.focus(&self.input_focus);
        cx.notify();
    }

    fn handle_key(&mut self, event: &KeyDownEvent, cx: &mut Context<Self>) {
        let modifiers = event.keystroke.modifiers;
        if self.editing.is_none() && (modifiers.control || modifiers.platform) && !modifiers.alt {
            match event.keystroke.key.as_str() {
                "z" if modifiers.shift => {
                    self.redo(cx);
                    return;
                }
                "z" => {
                    self.undo(cx);
                    return;
                }
                "y" => {
                    self.redo(cx);
                    return;
                }
                _ => {}
            }
        }
        if self.editing.is_none() {
            return;
        }
        match event.keystroke.key.as_str() {
            "enter" => self.commit_edit(cx),
            "escape" => {
                self.editing = None;
                self.status = "Edición cancelada.".into();
                cx.notify();
            }
            "backspace" => {
                self.input_buffer.pop();
                cx.notify();
            }
            _ => {
                if let Some(character) = &event.keystroke.key_char {
                    self.input_buffer.push_str(character);
                    cx.notify();
                }
            }
        }
    }

    fn commit_edit(&mut self, cx: &mut Context<Self>) {
        let Some(target) = self.editing.take() else {
            return;
        };
        let value = self.input_buffer.trim().to_string();
        let result = match target {
            EditTarget::ProjectName => {
                if value.is_empty() {
                    Err("El nombre del proyecto no puede estar vacío.".into())
                } else {
                    self.workspace.project_name = value;
                    Ok(())
                }
            }
            EditTarget::NodeName(id) => rename_node(&mut self.workspace, &id, &value),
            EditTarget::GroupName(id) => self.workspace.rename_group(&id, &value),
            EditTarget::GroupClass(id) => {
                if let Some(group) = self
                    .workspace
                    .groups()
                    .into_iter()
                    .find(|group| group.id == id)
                {
                    let group_name = group.name;
                    for node in &mut self.workspace.nodes {
                        if node.data.group_id.as_deref() == Some(id.as_str())
                            || (node.data.group_id.is_none()
                                && node.data.group.as_deref() == Some(group_name.as_str()))
                        {
                            node.data.group_class = (!value.is_empty()).then(|| value.clone());
                        }
                    }
                    self.active_group = Some(id);
                    Ok(())
                } else {
                    Err("El grupo ya no existe.".into())
                }
            }
            EditTarget::ColumnName(node_id, column_id) => {
                if value.is_empty() {
                    Err("El nombre del campo no puede estar vacío.".into())
                } else if let Some(column) = self
                    .workspace
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == node_id)
                    .and_then(|node| node.data.columns.iter_mut().find(|c| c.id == column_id))
                {
                    column.name = value;
                    Ok(())
                } else {
                    Err("El campo ya no existe.".into())
                }
            }
            EditTarget::ColumnDefinition(node_id, column_id) => {
                let definition = serde_yaml::from_str(&value)
                    .map_err(|error| format!("Definición YAML inválida: {error}"));
                match definition {
                    Ok(definition) => {
                        if let Some(column) = self
                            .workspace
                            .nodes
                            .iter_mut()
                            .find(|node| node.id == node_id)
                            .and_then(|node| {
                                node.data.columns.iter_mut().find(|c| c.id == column_id)
                            })
                        {
                            column.definition = definition;
                            Ok(())
                        } else {
                            Err("El campo ya no existe.".into())
                        }
                    }
                    Err(error) => Err(error),
                }
            }
            EditTarget::ColumnAttributes(node_id, column_id) => {
                self.update_column_parts(&node_id, &column_id, |parts| parts.attributes = value)
            }
            EditTarget::ColumnDefault(node_id, column_id) => {
                self.update_column_parts(&node_id, &column_id, |parts| {
                    parts.default = (!value.is_empty()).then(|| encode_column_value(&value));
                })
            }
            EditTarget::ColumnComment(node_id, column_id) => {
                self.update_column_parts(&node_id, &column_id, |parts| {
                    parts.comment = (!value.is_empty()).then(|| encode_column_value(&value));
                })
            }
            EditTarget::ColumnExtras(node_id, column_id) => {
                self.update_column_parts(&node_id, &column_id, |parts| {
                    parts.extras = tokenize_column_definition(&value);
                })
            }
            EditTarget::DefinitionText(node_id, path) => self.update_definition_path(
                &node_id,
                &path,
                (!value.is_empty()).then_some(serde_yaml::Value::String(value)),
            ),
            EditTarget::DefinitionYaml(node_id, key) => {
                let parsed = if value.is_empty() {
                    Ok(None)
                } else {
                    serde_yaml::from_str(&value)
                        .map(Some)
                        .map_err(|error| format!("YAML inválido: {error}"))
                };
                parsed.and_then(|parsed| {
                    self.update_node_definition(&node_id, |definition| {
                        if let Some(parsed) = parsed {
                            mapping_set(definition, &key, parsed);
                        } else {
                            mapping_remove(definition, &key);
                        }
                    })
                })
            }
            EditTarget::ControllerStatementValue(node_id, section_key, statement_key) => {
                if let Some(node) = self
                    .workspace
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == node_id)
                {
                    node.data
                        .definition
                        .as_mapping_mut()
                        .ok_or_else(|| "La definición del controlador no es un mapa.".to_string())
                        .and_then(|definition| {
                            set_controller_statement_value(
                                definition,
                                &section_key,
                                &statement_key,
                                value,
                            )
                        })
                } else {
                    Err("El controlador ya no existe.".into())
                }
            }
            EditTarget::ControllerMethodName(node_id, previous) => {
                if value.is_empty() {
                    Err("El nombre del método no puede estar vacío.".into())
                } else if let Some(node) = self
                    .workspace
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == node_id)
                {
                    node.data
                        .definition
                        .as_mapping_mut()
                        .ok_or_else(|| "La definición del controlador no es un mapa.".to_string())
                        .and_then(|definition| {
                            rename_controller_method(definition, &previous, &value)
                        })
                } else {
                    Err("El controlador ya no existe.".into())
                }
            }
            EditTarget::RelationshipTarget(node_id, relationship_id) => {
                if value.is_empty() {
                    Err("El destino de la relación no puede estar vacío.".into())
                } else if let Some(relationship) = self
                    .workspace
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == node_id)
                    .and_then(|node| {
                        node.data
                            .relationships
                            .iter_mut()
                            .find(|relationship| relationship.id == relationship_id)
                    })
                {
                    relationship.target = value;
                    Ok(())
                } else {
                    Err("La relación ya no existe.".into())
                }
            }
        };
        match result {
            Ok(()) => {
                self.status = "Cambios guardados.".into();
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn undo(&mut self, cx: &mut Context<Self>) {
        if self.editing.is_some() {
            self.status = "Guarda o cancela la edición antes de deshacer.".into();
            cx.notify();
            return;
        }
        if !self.history.undo(&mut self.workspace) {
            self.status = "No hay cambios para deshacer.".into();
            cx.notify();
            return;
        }
        self.reconcile_history_view_state();
        self.status = "Cambio deshecho.".into();
        self.save_workspace_state();
        cx.notify();
    }

    fn redo(&mut self, cx: &mut Context<Self>) {
        if self.editing.is_some() {
            self.status = "Guarda o cancela la edición antes de rehacer.".into();
            cx.notify();
            return;
        }
        if !self.history.redo(&mut self.workspace) {
            self.status = "No hay cambios para rehacer.".into();
            cx.notify();
            return;
        }
        self.reconcile_history_view_state();
        self.status = "Cambio rehecho.".into();
        self.save_workspace_state();
        cx.notify();
    }

    fn reconcile_history_view_state(&mut self) {
        self.selected_ids
            .retain(|selected| self.workspace.nodes.iter().any(|node| &node.id == selected));
        let groups = self.workspace.groups();
        if self
            .active_group
            .as_ref()
            .is_some_and(|active_id| !groups.iter().any(|group| &group.id == active_id))
        {
            self.active_group = None;
        }
        self.selection_menu = None;
    }

    fn persist(&mut self) {
        self.history.record(&self.workspace);
        self.save_workspace_state();
    }

    fn save_workspace_state(&mut self) {
        match save_workspace(&self.workspace) {
            Ok(()) => {}
            Err(error) => self.status = format!("No se pudo guardar el espacio local: {error}"),
        }
    }

    fn update_column_parts(
        &mut self,
        node_id: &str,
        column_id: &str,
        update: impl FnOnce(&mut ColumnDefinitionParts),
    ) -> Result<(), String> {
        let Some(column) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
            .and_then(|node| {
                node.data
                    .columns
                    .iter_mut()
                    .find(|column| column.id == column_id)
            })
        else {
            return Err("El campo ya no existe.".into());
        };
        let mut parts = parse_column_definition(&column.definition);
        update(&mut parts);
        column.definition = serde_yaml::Value::String(compose_column_definition(parts));
        Ok(())
    }

    fn select_column_type(
        &mut self,
        node_id: &str,
        column_id: &str,
        kind: &str,
        cx: &mut Context<Self>,
    ) {
        match self.update_column_parts(node_id, column_id, |parts| parts.kind = kind.into()) {
            Ok(()) => {
                self.status = format!("Tipo de campo actualizado a {kind}.");
                self.persist();
            }
            Err(error) => self.status = error,
        }
        self.selection_menu = None;
        cx.notify();
    }

    fn toggle_column_flag(
        &mut self,
        node_id: &str,
        column_id: &str,
        flag: ColumnFlag,
        cx: &mut Context<Self>,
    ) {
        match self.update_column_parts(node_id, column_id, |parts| {
            let enabled = match flag {
                ColumnFlag::Nullable => &mut parts.nullable,
                ColumnFlag::Unique => &mut parts.unique,
                ColumnFlag::Index => &mut parts.index,
                ColumnFlag::Unsigned => &mut parts.unsigned,
                ColumnFlag::Primary => &mut parts.primary,
                ColumnFlag::UseCurrent => &mut parts.use_current,
            };
            *enabled = !*enabled;
        }) {
            Ok(()) => {
                self.status = "Atributos del campo actualizados.".into();
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn update_relationship(
        &mut self,
        node_id: &str,
        relationship_id: &str,
        update: impl FnOnce(&mut Relationship),
    ) -> Result<(), String> {
        let Some(relationship) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
            .and_then(|node| {
                node.data
                    .relationships
                    .iter_mut()
                    .find(|relationship| relationship.id == relationship_id)
            })
        else {
            return Err("La relación ya no existe.".into());
        };
        update(relationship);
        Ok(())
    }

    fn select_relationship_type(
        &mut self,
        node_id: &str,
        relationship_id: &str,
        kind: &str,
        cx: &mut Context<Self>,
    ) {
        match self.update_relationship(node_id, relationship_id, |relationship| {
            relationship.kind = kind.into();
        }) {
            Ok(()) => {
                self.status = format!("Tipo de relación actualizado a {kind}.");
                self.persist();
            }
            Err(error) => self.status = error,
        }
        self.selection_menu = None;
        cx.notify();
    }

    fn select_relationship_target(
        &mut self,
        node_id: &str,
        relationship_id: &str,
        target: &str,
        cx: &mut Context<Self>,
    ) {
        match self.update_relationship(node_id, relationship_id, |relationship| {
            relationship.target = target.into();
        }) {
            Ok(()) => {
                self.status = format!("Destino de relación actualizado a {target}.");
                self.persist();
            }
            Err(error) => self.status = error,
        }
        self.selection_menu = None;
        cx.notify();
    }

    fn select_controller_model(
        &mut self,
        node_id: &str,
        model_id: Option<String>,
        cx: &mut Context<Self>,
    ) {
        if let Some(node) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
        {
            node.data.model_id = model_id;
            self.status = "Vínculo del controlador actualizado.".into();
            self.persist();
        } else {
            self.status = "El controlador ya no existe.".into();
        }
        self.selection_menu = None;
        cx.notify();
    }

    fn toggle_selection_menu(&mut self, menu: SelectionMenu, cx: &mut Context<Self>) {
        self.selection_menu = if self.selection_menu.as_ref() == Some(&menu) {
            None
        } else {
            Some(menu)
        };
        cx.notify();
    }

    fn update_node_definition(
        &mut self,
        node_id: &str,
        update: impl FnOnce(&mut serde_yaml::Mapping),
    ) -> Result<(), String> {
        let Some(node) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
        else {
            return Err("El nodo ya no existe.".into());
        };
        let Some(definition) = node.data.definition.as_mapping_mut() else {
            return Err("La definición YAML del nodo no es un mapa.".into());
        };
        update(definition);
        Ok(())
    }

    fn update_definition_path(
        &mut self,
        node_id: &str,
        path: &[String],
        value: Option<serde_yaml::Value>,
    ) -> Result<(), String> {
        self.update_node_definition(node_id, |definition| {
            set_mapping_path(definition, path, value);
        })
    }

    fn set_model_primary_key(&mut self, node_id: &str, value: &str, cx: &mut Context<Self>) {
        let result = self.update_node_definition(node_id, |definition| {
            set_model_primary_key_definition(definition, value);
        });
        self.finish_definition_edit(result, format!("Clave primaria: {value}."), cx);
    }

    fn set_model_toggle(
        &mut self,
        node_id: &str,
        setting: ModelSetting,
        enabled: bool,
        cx: &mut Context<Self>,
    ) {
        let result = self.update_node_definition(node_id, |definition| {
            set_model_definition_toggle(definition, setting, enabled);
        });
        if result.is_ok() && setting == ModelSetting::Seeder {
            if let Some(node) = self
                .workspace
                .nodes
                .iter_mut()
                .find(|node| node.id == node_id)
            {
                node.data.seeder = enabled;
            }
        }
        self.finish_definition_edit(
            result,
            format!("Opción actualizada: {}.", setting.label()),
            cx,
        );
    }

    fn set_model_pivot(&mut self, node_id: &str, enabled: bool, cx: &mut Context<Self>) {
        let result = self.update_definition_path(
            node_id,
            &["meta".into(), "pivot".into()],
            enabled.then_some(serde_yaml::Value::Bool(true)),
        );
        self.finish_definition_edit(result, "Meta de modelo actualizada.".into(), cx);
    }

    fn set_controller_kind(&mut self, node_id: &str, kind: &str, cx: &mut Context<Self>) {
        let mut kind_error = None;
        let result = self.update_node_definition(node_id, |definition| match kind {
            "web" | "api" | "invokable" | "custom" => {
                if let Err(error) = change_controller_kind(definition, kind) {
                    kind_error = Some(error);
                }
            }
            _ => {}
        });
        let result = result.and_then(|()| kind_error.map_or(Ok(()), Err));
        self.selection_menu = None;
        self.finish_definition_edit(result, format!("Tipo de controlador: {kind}."), cx);
    }

    fn reset_controller_invokable(&mut self, node_id: &str, cx: &mut Context<Self>) {
        let result = self.update_node_definition(node_id, |definition| {
            mapping_set(definition, "invokable", serde_yaml::Value::Bool(true));
        });
        self.finish_definition_edit(result, "__invoke restablecido.".into(), cx);
    }

    fn toggle_resource_action(
        &mut self,
        node_id: &str,
        kind: &str,
        action: &str,
        enabled: bool,
        cx: &mut Context<Self>,
    ) {
        let mut action_error = None;
        let result = self.update_node_definition(node_id, |definition| {
            if let Err(error) = set_resource_action(definition, kind, action, enabled) {
                action_error = Some(error);
            }
        });
        let result = result.and_then(|()| action_error.map_or(Ok(()), Err));
        self.finish_definition_edit(
            result,
            format!(
                "Acción {} {}.",
                action,
                if enabled { "activada" } else { "desactivada" }
            ),
            cx,
        );
    }

    fn finish_definition_edit(
        &mut self,
        result: Result<(), String>,
        success: String,
        cx: &mut Context<Self>,
    ) {
        match result {
            Ok(()) => {
                self.status = success;
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn set_controller_policies(&mut self, node_id: &str, enabled: bool, cx: &mut Context<Self>) {
        let result = self.update_definition_path(
            node_id,
            &["meta".into(), "policies".into()],
            enabled.then_some(serde_yaml::Value::Bool(true)),
        );
        self.finish_definition_edit(result, "Políticas actualizadas.".into(), cx);
    }

    fn select_controller_statement_type(
        &mut self,
        node_id: &str,
        section_key: &str,
        statement_key: &str,
        statement_type: &str,
        cx: &mut Context<Self>,
    ) {
        let result = self.update_node_definition(node_id, |definition| {
            let Some(section) = mapping_get(definition, section_key)
                .and_then(serde_yaml::Value::as_mapping)
                .cloned()
            else {
                return;
            };
            let duplicate = section
                .keys()
                .filter_map(serde_yaml::Value::as_str)
                .any(|key| {
                    key != statement_key
                        && statement_base_key(key).eq_ignore_ascii_case(statement_type)
                        && !is_repeatable_statement(statement_type)
                });
            if duplicate {
                return;
            }
            let Some(old_value) = section
                .get(serde_yaml::Value::String(statement_key.into()))
                .cloned()
            else {
                return;
            };
            let suffix = statement_key
                .strip_prefix(statement_base_key(statement_key))
                .filter(|suffix| suffix.starts_with('-'))
                .unwrap_or("");
            let next_key = if is_repeatable_statement(statement_type) {
                format!("{statement_type}{suffix}")
            } else {
                statement_type.into()
            };
            if let Some(section) = mapping_get(definition, section_key)
                .and_then(serde_yaml::Value::as_mapping)
                .cloned()
            {
                if section.contains_key(serde_yaml::Value::String(next_key.clone())) {
                    return;
                }
            }
            let Some(section_key_value) = mapping_key(definition, section_key) else {
                return;
            };
            let Some(section) = definition
                .get_mut(&section_key_value)
                .and_then(serde_yaml::Value::as_mapping_mut)
            else {
                return;
            };
            mapping_remove(section, statement_key);
            mapping_set(section, &next_key, old_value);
        });
        self.selection_menu = None;
        self.finish_definition_edit(
            result,
            format!("Sentencia actualizada a {statement_type}."),
            cx,
        );
    }

    fn add_controller_statement(
        &mut self,
        node_id: &str,
        section_key: &str,
        cx: &mut Context<Self>,
    ) {
        let result = self.update_node_definition(node_id, |definition| {
            let section_key_value = mapping_key(definition, section_key);
            if let Some(key) = &section_key_value {
                if let Some(serde_yaml::Value::Bool(true)) = definition.get(key)
                    && section_key.eq_ignore_ascii_case("invokable")
                {
                    mapping_set(
                        definition,
                        section_key,
                        serde_yaml::Value::Mapping(serde_yaml::Mapping::new()),
                    );
                }
            } else {
                mapping_set(
                    definition,
                    section_key,
                    serde_yaml::Value::Mapping(serde_yaml::Mapping::new()),
                );
            }
            let Some(section_key_value) = mapping_key(definition, section_key) else {
                return;
            };
            let Some(section) = definition
                .get_mut(&section_key_value)
                .and_then(serde_yaml::Value::as_mapping_mut)
            else {
                return;
            };
            let statement_key = if mapping_get(section, "query").is_none() {
                "query".into()
            } else {
                let index = (2..)
                    .find(|index| mapping_get(section, &format!("dispatch-{index}")).is_none())
                    .unwrap_or(2);
                format!("dispatch-{index}")
            };
            mapping_set(
                section,
                &statement_key,
                serde_yaml::Value::String(String::new()),
            );
        });
        self.finish_definition_edit(result, "Sentencia agregada.".into(), cx);
    }

    fn delete_controller_statement(
        &mut self,
        node_id: &str,
        section_key: &str,
        statement_key: &str,
        cx: &mut Context<Self>,
    ) {
        let result = self.update_node_definition(node_id, |definition| {
            let Some(section_key_value) = mapping_key(definition, section_key) else {
                return;
            };
            let Some(section) = definition
                .get_mut(&section_key_value)
                .and_then(serde_yaml::Value::as_mapping_mut)
            else {
                return;
            };
            mapping_remove(section, statement_key);
        });
        self.finish_definition_edit(result, "Sentencia eliminada.".into(), cx);
    }

    fn add_controller_method(&mut self, node_id: &str, cx: &mut Context<Self>) {
        let result = self.update_node_definition(node_id, |definition| {
            let mut index = 1;
            let method = loop {
                let candidate = if index == 1 {
                    "action".to_string()
                } else {
                    format!("action{index}")
                };
                if mapping_key(definition, &candidate).is_none() {
                    break candidate;
                }
                index += 1;
            };
            let mut body = serde_yaml::Mapping::new();
            body.insert(
                serde_yaml::Value::String("query".into()),
                serde_yaml::Value::String(String::new()),
            );
            mapping_set(definition, &method, serde_yaml::Value::Mapping(body));
        });
        self.finish_definition_edit(result, "Método agregado.".into(), cx);
    }

    fn delete_controller_method(&mut self, node_id: &str, method: &str, cx: &mut Context<Self>) {
        let result =
            self.update_node_definition(node_id, |definition| mapping_remove(definition, method));
        self.finish_definition_edit(result, "Método eliminado.".into(), cx);
    }

    fn add_model(&mut self, cx: &mut Context<Self>) {
        let id = self.workspace.add_model();
        self.attach_to_active_group(&id);
        self.selected_ids = HashSet::from([id]);
        self.status = "Modelo agregado.".into();
        self.persist();
        cx.notify();
    }

    fn add_controller(&mut self, cx: &mut Context<Self>) {
        let id = self.workspace.add_controller();
        self.attach_to_active_group(&id);
        self.selected_ids = HashSet::from([id]);
        self.status = "Controlador agregado.".into();
        self.persist();
        cx.notify();
    }

    fn attach_to_active_group(&mut self, node_id: &str) {
        let Some(group_id) = self.active_group.as_deref() else {
            return;
        };
        let Some(group) = self
            .workspace
            .groups()
            .into_iter()
            .find(|group| group.id == group_id)
        else {
            return;
        };
        let ids = HashSet::from([node_id.to_string()]);
        if let Err(error) = self.workspace.assign_group(&ids, &group.name) {
            self.status = error;
        }
    }

    fn add_selection_to_group(&mut self, group_id: &str, cx: &mut Context<Self>) {
        if self.selected_ids.is_empty() {
            self.status = "Selecciona uno o más nodos para añadirlos a un grupo.".into();
            cx.notify();
            return;
        }
        let Some(group) = self
            .workspace
            .groups()
            .into_iter()
            .find(|group| group.id == group_id)
        else {
            self.status = "El grupo ya no existe.".into();
            cx.notify();
            return;
        };
        match self.workspace.assign_group(&self.selected_ids, &group.name) {
            Ok(id) => {
                self.active_group = Some(id);
                self.fit_canvas(cx);
                self.status = format!("Selección añadida al grupo «{}».", group.name);
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn group_selection(&mut self, cx: &mut Context<Self>) {
        if self.selected_ids.is_empty() {
            self.status = "Selecciona uno o más nodos para agrupar.".into();
            cx.notify();
            return;
        }
        let groups = self.workspace.groups();
        let name = (1..)
            .map(|index| format!("Group {index}"))
            .find(|name| {
                !groups
                    .iter()
                    .any(|group| group.name.eq_ignore_ascii_case(name))
            })
            .unwrap_or_else(|| "Group".into());
        match self.workspace.assign_group(&self.selected_ids, &name) {
            Ok(id) => {
                self.active_group = Some(id);
                self.status = format!("Nodos agrupados en «{name}».");
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn add_column(&mut self, node_id: &str, cx: &mut Context<Self>) {
        let Some(node) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
        else {
            self.status = "El modelo ya no existe.".into();
            cx.notify();
            return;
        };
        let name = (1..)
            .map(|index| format!("field_{index}"))
            .find(|name| !node.data.columns.iter().any(|column| column.name == *name))
            .unwrap_or_else(|| "field".into());
        node.data.columns.push(Column {
            id: format!("col-{}", uuid::Uuid::new_v4()),
            name,
            definition: serde_yaml::Value::String("string".into()),
        });
        self.status = "Campo agregado; pulsa su nombre para editarlo.".into();
        self.persist();
        cx.notify();
    }

    fn add_relationship(&mut self, node_id: &str, cx: &mut Context<Self>) {
        match self.workspace.add_relationship(node_id) {
            Ok(()) => {
                self.status = "Relación belongsTo agregada.".into();
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn delete_relationship(
        &mut self,
        node_id: &str,
        relationship_id: &str,
        cx: &mut Context<Self>,
    ) {
        if let Some(node) = self
            .workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
        {
            node.data
                .relationships
                .retain(|relationship| relationship.id != relationship_id);
            self.status = "Relación eliminada.".into();
            self.persist();
        }
        cx.notify();
    }

    fn move_selected(&mut self, dx: f64, dy: f64, cx: &mut Context<Self>) {
        let Some(id) = self.selected_ids.iter().next().cloned() else {
            return;
        };
        if let Some(node) = self.workspace.nodes.iter_mut().find(|node| node.id == id) {
            node.position.x += dx;
            node.position.y += dy;
            self.status = "Posición del nodo actualizada.".into();
            self.persist();
        }
        cx.notify();
    }

    fn remove_selected(&mut self, cx: &mut Context<Self>) {
        let ids = self.selected_ids.iter().cloned().collect::<Vec<_>>();
        for id in ids {
            self.workspace.remove_node(&id);
        }
        self.selected_ids.clear();
        self.status = "Nodo(s) eliminado(s).".into();
        self.persist();
        cx.notify();
    }

    fn open_yaml(&mut self, cx: &mut Context<Self>) {
        let picked = rfd::FileDialog::new()
            .add_filter("Blueprint draft", &["yaml", "yml"])
            .pick_file();
        let Some(path) = picked else {
            return;
        };
        match fs::read_to_string(&path)
            .map_err(|error| format!("No se pudo leer {}: {error}", path.display()))
            .and_then(|text| import_yaml(&text))
        {
            Ok(workspace) => {
                self.workspace = workspace;
                self.selected_ids.clear();
                self.active_group = None;
                self.fit_canvas(cx);
                self.status = format!("Borrador importado: {}.", path.display());
                self.persist();
            }
            Err(error) => self.status = error,
        }
        cx.notify();
    }

    fn export_yaml(&mut self, cx: &mut Context<Self>) {
        let suggested_name = format!(
            "{}.yaml",
            self.workspace
                .project_name
                .to_lowercase()
                .chars()
                .map(|character| if character.is_ascii_alphanumeric() {
                    character
                } else {
                    '-'
                })
                .collect::<String>()
                .trim_matches('-')
        );
        let picked = rfd::FileDialog::new()
            .add_filter("Blueprint draft", &["yaml", "yml"])
            .set_file_name(if suggested_name == ".yaml" {
                "draft.yaml"
            } else {
                &suggested_name
            })
            .save_file();
        let Some(path) = picked else {
            return;
        };
        match export_yaml(&self.workspace).and_then(|text| {
            fs::write(&path, text)
                .map_err(|error| format!("No se pudo guardar {}: {error}", path.display()))
        }) {
            Ok(()) => self.status = format!("YAML exportado: {}.", path.display()),
            Err(error) => self.status = error,
        }
        cx.notify();
    }
}

impl Render for Studio {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let groups = self.workspace.groups();
        let visible_nodes = self
            .visible_canvas_nodes()
            .into_iter()
            .cloned()
            .collect::<Vec<_>>();
        let selected = self
            .selected_ids
            .iter()
            .next()
            .and_then(|id| self.workspace.nodes.iter().find(|node| &node.id == id))
            .cloned();

        div()
            .size_full()
            .track_focus(&self.input_focus)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                this.handle_key(event, cx);
            }))
            .flex()
            .flex_col()
            .bg(rgb(0x10151c))
            .text_color(rgb(0xe6edf3))
            .child(self.render_header(cx))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .overflow_hidden()
                    .gap_3()
                    .p_3()
                    .child(self.render_groups(&groups, cx))
                    .child(self.render_canvas(&visible_nodes, cx))
                    .child(self.render_inspector(selected.as_ref(), cx)),
            )
            .child(self.render_status_bar())
    }
}

impl Studio {
    fn render_header(&mut self, cx: &mut Context<Self>) -> Div {
        let mut toolbar = div()
            .flex()
            .items_center()
            .gap_2()
            .child(div().text_xl().child("Blueprint Studio · GPUI"))
            .child(
                action_button_with_id(
                    "project-name",
                    &format!("Proyecto: {}", self.workspace.project_name),
                )
                .on_click(cx.listener(|this, _, window, cx| {
                    this.start_edit(
                        EditTarget::ProjectName,
                        this.workspace.project_name.clone(),
                        window,
                        cx,
                    );
                })),
            );
        for (menu, label, id) in [
            (ToolbarMenu::File, "Archivo", "file"),
            (ToolbarMenu::Edit, "Editar", "edit"),
            (ToolbarMenu::Add, "Agregar", "add"),
            (ToolbarMenu::Selection, "Organizar", "selection"),
            (ToolbarMenu::View, "Vista", "view"),
        ] {
            let open = self.toolbar_menu == Some(menu);
            toolbar = toolbar.child(
                action_button_with_id(
                    format!("toolbar-menu-{id}"),
                    &format!("{label} {}", if open { "▴" } else { "▾" }),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.toolbar_menu = if this.toolbar_menu == Some(menu) {
                        None
                    } else {
                        Some(menu)
                    };
                    cx.notify();
                })),
            );
        }

        let mut header = div()
            .flex()
            .flex_col()
            .gap_2()
            .p_3()
            .border_b_1()
            .border_color(rgb(0x303942))
            .child(toolbar);
        if let Some(menu) = self.toolbar_menu {
            let mut menu_row = div()
                .flex()
                .items_center()
                .gap_2()
                .p_2()
                .rounded_md()
                .bg(rgb(0x19212b));
            match menu {
                ToolbarMenu::File => {
                    menu_row = menu_row
                        .child(action_button_with_id("open-yaml", "Abrir YAML").on_click(
                            cx.listener(|this, _, _, cx| {
                                this.toolbar_menu = None;
                                this.open_yaml(cx);
                            }),
                        ))
                        .child(
                            action_button_with_id("export-yaml", "Exportar YAML").on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.toolbar_menu = None;
                                    this.export_yaml(cx);
                                }),
                            ),
                        );
                }
                ToolbarMenu::Edit => {
                    menu_row = menu_row
                        .child(
                            history_action_button_with_id(
                                "undo",
                                "Deshacer",
                                self.history.can_undo(),
                            )
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.toolbar_menu = None;
                                this.undo(cx);
                            })),
                        )
                        .child(
                            history_action_button_with_id(
                                "redo",
                                "Rehacer",
                                self.history.can_redo(),
                            )
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.toolbar_menu = None;
                                this.redo(cx);
                            })),
                        );
                }
                ToolbarMenu::Add => {
                    menu_row =
                        menu_row
                            .child(action_button_with_id("add-model", "Modelo").on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.toolbar_menu = None;
                                    this.add_model(cx);
                                }),
                            ))
                            .child(
                                action_button_with_id("add-controller", "Controlador").on_click(
                                    cx.listener(|this, _, _, cx| {
                                        this.toolbar_menu = None;
                                        this.add_controller(cx);
                                    }),
                                ),
                            );
                }
                ToolbarMenu::Selection => {
                    menu_row = menu_row
                        .child(
                            action_button_with_id(
                                "toggle-multi-select",
                                if self.multi_select {
                                    "Clic añade selección: sí"
                                } else {
                                    "Clic añade selección: no"
                                },
                            )
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.multi_select = !this.multi_select;
                                cx.notify();
                            })),
                        )
                        .child(
                            action_button_with_id(
                                "group-selection",
                                &format!("Agrupar selección ({})", self.selected_ids.len()),
                            )
                            .on_click(cx.listener(|this, _, _, cx| this.group_selection(cx))),
                        )
                        .child(
                            div()
                                .text_xs()
                                .text_color(rgb(0xaab7c4))
                                .child("Shift/Ctrl+clic alterna nodos"),
                        );
                }
                ToolbarMenu::View => {
                    menu_row = menu_row.child(
                        action_button_with_id(
                            "toggle-yaml-preview",
                            if self.show_yaml {
                                "Ocultar YAML"
                            } else {
                                "Ver YAML"
                            },
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.show_yaml = !this.show_yaml;
                            this.toolbar_menu = None;
                            cx.notify();
                        })),
                    );
                }
            }
            header = header.child(menu_row);
        }
        header
    }

    fn render_groups(&mut self, groups: &[Group], cx: &mut Context<Self>) -> Stateful<Div> {
        let mut content = div()
            .flex()
            .flex_col()
            .gap_2()
            .p_3()
            .child(div().text_lg().child("Grupos"))
            .child(
                action_button("Todos los nodos").on_click(cx.listener(|this, _, _, cx| {
                    this.active_group = None;
                    this.fit_canvas(cx);
                    cx.notify();
                })),
            );
        let panel = div()
            .id("groups-panel")
            .w(px(220.0))
            .h_full()
            .flex_none()
            .overflow_y_scroll()
            .rounded_md()
            .bg(rgb(0x19212b));
        for group in groups {
            let group_id = group.id.clone();
            let name = group.name.clone();
            let active = self.active_group.as_deref() == Some(&group.id);
            let rename_id = group.id.clone();
            let class_id = group.id.clone();
            let add_selection_id = group.id.clone();
            let ungroup_id = group.id.clone();
            let class_path = if group.class_path.is_empty() {
                group.name.clone()
            } else {
                group.class_path.clone()
            };
            content = content.child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .rounded_md()
                    .bg(if active { rgb(0x30455b) } else { rgb(0x202b37) })
                    .child(
                        div()
                            .id(element_id(format!("group-{}-select", group.id)))
                            .cursor_pointer()
                            .child(format!(
                                "Grupo: {} · {} nodo(s)",
                                group.name,
                                group.node_ids.len()
                            ))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.active_group = Some(group_id.clone());
                                this.fit_canvas(cx);
                                cx.notify();
                            })),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(rgb(0xaab7c4))
                            .child(format!("Namespace: {class_path}")),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_wrap()
                            .gap_1()
                            .child(
                                action_button_with_id(
                                    format!("group-{}-rename", group.id),
                                    "Renombrar",
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.start_edit(
                                            EditTarget::GroupName(rename_id.clone()),
                                            name.clone(),
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(
                                    format!("group-{}-add-selection", group.id),
                                    "Añadir selección",
                                )
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.add_selection_to_group(&add_selection_id, cx);
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(
                                    format!("group-{}-namespace", group.id),
                                    "Namespace",
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.start_edit(
                                            EditTarget::GroupClass(class_id.clone()),
                                            class_path.clone(),
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(
                                    format!("group-{}-ungroup", group.id),
                                    "Desagrupar",
                                )
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.workspace.ungroup(&ungroup_id);
                                        this.active_group = None;
                                        this.fit_canvas(cx);
                                        this.status = "Grupo desagrupado.".into();
                                        this.persist();
                                        cx.notify();
                                    },
                                )),
                            ),
                    ),
            );
        }
        panel.child(content)
    }

    fn render_canvas(&mut self, nodes: &[Node], cx: &mut Context<Self>) -> Stateful<Div> {
        let offset = self.canvas_offset;
        let zoom = self.canvas_zoom;
        let (_, _, canvas_width, canvas_height) = self.canvas_metrics.get();
        let metrics = Rc::clone(&self.canvas_metrics);
        let mut panel = div()
            .id("graph-canvas")
            .flex_1()
            .relative()
            .overflow_hidden()
            .rounded_md()
            .bg(rgb(0x111923))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.begin_canvas_gesture(event, cx)
                }),
            )
            .on_mouse_down(
                MouseButton::Middle,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.begin_canvas_gesture(event, cx)
                }),
            )
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.begin_canvas_gesture(event, cx)
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, event: &MouseUpEvent, _, cx| {
                    this.finish_canvas_gesture(event, cx)
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, event: &MouseUpEvent, _, cx| {
                    this.finish_canvas_gesture(event, cx)
                }),
            )
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                this.move_canvas_pointer(event, cx)
            }))
            .on_scroll_wheel(cx.listener(|this, event: &ScrollWheelEvent, _, cx| {
                this.handle_canvas_scroll(event, cx)
            }))
            .child(
                div()
                    .absolute()
                    .left(px(0.0))
                    .top(px(0.0))
                    .size_full()
                    .child(canvas(
                        move |bounds, _, _| {
                            metrics.set((
                                f32::from(bounds.origin.x),
                                f32::from(bounds.origin.y),
                                f32::from(bounds.size.width),
                                f32::from(bounds.size.height),
                            ));
                        },
                        move |bounds, _, window, _| {
                            let origin = bounds.origin;
                            let width = f32::from(bounds.size.width);
                            let height = f32::from(bounds.size.height);
                            let mut grid = PathBuilder::stroke(px(1.0));
                            let spacing = (24.0 * zoom).max(12.0);
                            let start_x = offset.0.rem_euclid(spacing);
                            let start_y = offset.1.rem_euclid(spacing);
                            let mut x = start_x;
                            while x < width {
                                grid.move_to(point(origin.x + px(x), origin.y));
                                grid.line_to(point(origin.x + px(x), origin.y + px(height)));
                                x += spacing;
                            }
                            let mut y = start_y;
                            while y < height {
                                grid.move_to(point(origin.x, origin.y + px(y)));
                                grid.line_to(point(origin.x + px(width), origin.y + px(y)));
                                y += spacing;
                            }
                            if let Ok(path) = grid.build() {
                                window.paint_path(path, rgb(0x25313d));
                            }
                        },
                    )),
            );

        let groups = self.workspace.groups();
        for group in groups {
            let members = nodes
                .iter()
                .filter(|node| {
                    group.node_ids.contains(&node.id)
                        || (node.data.group_id.is_none()
                            && node.data.group.as_deref() == Some(group.name.as_str()))
                })
                .collect::<Vec<_>>();
            if members.is_empty() {
                continue;
            }
            let left = members
                .iter()
                .map(|node| node.position.x as f32)
                .fold(f32::INFINITY, f32::min);
            let top = members
                .iter()
                .map(|node| node.position.y as f32)
                .fold(f32::INFINITY, f32::min);
            let right = members
                .iter()
                .map(|node| node.position.x as f32 + CANVAS_NODE_WIDTH)
                .fold(f32::NEG_INFINITY, f32::max);
            let bottom = members
                .iter()
                .map(|node| node.position.y as f32 + canvas_node_height(node))
                .fold(f32::NEG_INFINITY, f32::max);
            let group_class = if group.class_path.is_empty() {
                group.name.clone()
            } else {
                group.class_path.clone()
            };
            panel = panel.child(
                div()
                    .absolute()
                    .left(px(offset.0 + (left - 20.0) * zoom))
                    .top(px(offset.1 + (top - 42.0) * zoom))
                    .w(px((right - left + 40.0) * zoom))
                    .h(px((bottom - top + 62.0) * zoom))
                    .p_2()
                    .rounded_lg()
                    .border_1()
                    .border_color(rgb(0x42566b))
                    .bg(rgb(0x172330))
                    .child(
                        div()
                            .text_size(px(12.0 * zoom))
                            .text_color(rgb(0xaab7c4))
                            .child(format!("{} · {}", group.name, group_class)),
                    ),
            );
        }

        let edge_geometry = self
            .workspace
            .edges()
            .into_iter()
            .filter_map(|edge| {
                let source = nodes.iter().find(|node| node.id == edge.source_id)?;
                let target = nodes.iter().find(|node| node.id == edge.target_id)?;
                let (start_x, start_y, end_x, end_y) = canvas_edge_points(source, target);
                Some((start_x, start_y, end_x, end_y, edge.label))
            })
            .collect::<Vec<_>>();
        let edge_geometry_for_paint = edge_geometry.clone();
        let preview_geometry = match &self.canvas_gesture {
            Some(CanvasGesture::Connect {
                source_id,
                cursor_x,
                cursor_y,
            }) => nodes
                .iter()
                .find(|node| &node.id == source_id)
                .map(|source| {
                    let start_x = source.position.x as f32
                        + if *cursor_x >= source.position.x as f32 + CANVAS_NODE_WIDTH / 2.0 {
                            CANVAS_NODE_WIDTH
                        } else {
                            0.0
                        };
                    let start_y = source.position.y as f32 + canvas_node_height(source) / 2.0;
                    (start_x, start_y, *cursor_x, *cursor_y)
                }),
            _ => None,
        };
        panel = panel.child(
            div()
                .absolute()
                .left(px(0.0))
                .top(px(0.0))
                .size_full()
                .child(canvas(
                    |_, _, _| (),
                    move |bounds, _, window, _| {
                        let origin = bounds.origin;
                        let mut paths = PathBuilder::stroke(px(2.0));
                        for (start_x, start_y, end_x, end_y, _) in &edge_geometry_for_paint {
                            paint_canvas_edge(
                                &mut paths, origin, offset, zoom, *start_x, *start_y, *end_x,
                                *end_y,
                            );
                        }
                        if let Some((start_x, start_y, end_x, end_y)) = preview_geometry {
                            paint_canvas_edge(
                                &mut paths, origin, offset, zoom, start_x, start_y, end_x, end_y,
                            );
                        }
                        if let Ok(path) = paths.build() {
                            window.paint_path(path, rgb(0x63b3ed));
                        }
                    },
                )),
        );

        for (start_x, start_y, end_x, end_y, label) in edge_geometry {
            let x = offset.0 + (start_x + end_x) * zoom / 2.0;
            let y = offset.1 + (start_y + end_y) * zoom / 2.0;
            panel = panel.child(
                div()
                    .absolute()
                    .left(px(x - 32.0))
                    .top(px(y - 10.0))
                    .px_1()
                    .rounded_sm()
                    .bg(rgb(0x111923))
                    .text_size(px(10.0 * zoom))
                    .text_color(rgb(0x9bd8ff))
                    .child(label),
            );
        }

        for node in nodes {
            let width = CANVAS_NODE_WIDTH * zoom;
            let height = canvas_node_height(node) * zoom;
            let left = offset.0 + node.position.x as f32 * zoom;
            let top = offset.1 + node.position.y as f32 * zoom;
            let selected = self.selected_ids.contains(&node.id);
            let title = format!(
                "{} · {}",
                if node.kind == "model" {
                    "Modelo"
                } else {
                    "Controlador"
                },
                node.data.name
            );
            let summary = if node.kind == "model" {
                format!(
                    "{} campo(s) · {} relación(es)",
                    node.data.columns.len(),
                    node.data.relationships.len()
                )
            } else {
                let model_name = node
                    .data
                    .model_id
                    .as_deref()
                    .and_then(|id| self.workspace.nodes.iter().find(|item| item.id == id))
                    .map(|model| model.data.name.as_str())
                    .unwrap_or("sin modelo");
                format!("Controlador · maneja {model_name}")
            };
            let mut card = div()
                .id(element_id(format!("canvas-node-{}", node.id)))
                .absolute()
                .left(px(left))
                .top(px(top))
                .w(px(width))
                .h(px(height))
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .border_1()
                .border_color(if selected {
                    rgb(0x60a5fa)
                } else {
                    rgb(0x3b4652)
                })
                .bg(if selected {
                    rgb(0x25374a)
                } else {
                    rgb(0x202b37)
                })
                .text_color(rgb(0xe6edf3))
                .child(
                    div()
                        .text_size(px(13.0 * zoom))
                        .font_weight(gpui::FontWeight::BOLD)
                        .child(title),
                )
                .child(
                    div()
                        .text_size(px(11.0 * zoom))
                        .text_color(rgb(0xaab7c4))
                        .child(summary),
                );
            if node.kind == "model" {
                if node.data.columns.is_empty() {
                    card = card.child(
                        div()
                            .text_size(px(10.0 * zoom))
                            .text_color(rgb(0x8f9eac))
                            .child("Sin campos"),
                    );
                }
                for column in &node.data.columns {
                    let definition = serde_yaml::to_string(&column.definition)
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    card = card.child(
                        div()
                            .text_size(px(10.0 * zoom))
                            .text_color(rgb(0xd1dbe5))
                            .child(format!("{} · {}", column.name, definition)),
                    );
                }
                if let Some(relationship) = node.data.relationships.first() {
                    card = card.child(
                        div()
                            .text_size(px(10.0 * zoom))
                            .text_color(rgb(0x9bd8ff))
                            .child(format!("{} → {}", relationship.kind, relationship.target)),
                    );
                }
            }
            if let Some(group) = node.data.group.as_deref() {
                card = card.child(
                    div()
                        .text_size(px(10.0 * zoom))
                        .text_color(rgb(0xaab7c4))
                        .child(format!("Grupo: {group}")),
                );
            }
            let handle_size = px(12.0 * zoom);
            let handle_top = px(height / 2.0 - f32::from(handle_size) / 2.0);
            card = card
                .child(
                    div()
                        .absolute()
                        .left(px(-f32::from(handle_size) / 2.0))
                        .top(handle_top)
                        .w(handle_size)
                        .h(handle_size)
                        .rounded_full()
                        .border_1()
                        .border_color(rgb(0x111923))
                        .bg(rgb(0x70c7ff)),
                )
                .child(
                    div()
                        .absolute()
                        .right(px(-f32::from(handle_size) / 2.0))
                        .top(handle_top)
                        .w(handle_size)
                        .h(handle_size)
                        .rounded_full()
                        .border_1()
                        .border_color(rgb(0x111923))
                        .bg(rgb(0x70c7ff)),
                );
            panel = panel.child(card);
        }

        if nodes.is_empty() {
            panel = panel.child(
                div()
                    .absolute()
                    .left(px(24.0))
                    .top(px(24.0))
                    .text_color(rgb(0xaab7c4))
                    .child("No hay nodos visibles. Agrega uno o cambia el filtro."),
            );
        }
        if let Some(layout) = MinimapLayout::new(nodes) {
            let minimap_metrics = Rc::clone(&self.minimap_metrics);
            let mut minimap_map = div()
                .id("canvas-minimap-map")
                .absolute()
                .left(px(8.0))
                .top(px(26.0))
                .w(px(MINIMAP_MAP_WIDTH))
                .h(px(MINIMAP_MAP_HEIGHT))
                .rounded_sm()
                .bg(rgb(0x10151c))
                .overflow_hidden()
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                        let (origin_x, origin_y, width, height) = this.minimap_metrics.get();
                        if width <= 0.0 || height <= 0.0 {
                            this.status = "El minimapa todavía no está listo.".into();
                            cx.stop_propagation();
                            cx.notify();
                            return;
                        }
                        let map_x = f32::from(event.position.x) - origin_x;
                        let map_y = f32::from(event.position.y) - origin_y;
                        let (graph_x, graph_y) = layout.graph_position(map_x, map_y);
                        this.center_canvas_on_graph(graph_x, graph_y);
                        cx.stop_propagation();
                        cx.notify();
                    }),
                )
                .child(
                    div()
                        .absolute()
                        .left(px(0.0))
                        .top(px(0.0))
                        .size_full()
                        .child(canvas(
                            move |bounds, _, _| {
                                minimap_metrics.set((
                                    f32::from(bounds.origin.x),
                                    f32::from(bounds.origin.y),
                                    f32::from(bounds.size.width),
                                    f32::from(bounds.size.height),
                                ));
                            },
                            |_, _, _, _| {},
                        )),
                );
            for node in nodes {
                let (left, top) = layout.project(node.position.x as f32, node.position.y as f32);
                minimap_map = minimap_map.child(
                    div()
                        .absolute()
                        .left(px(left))
                        .top(px(top))
                        .w(px((CANVAS_NODE_WIDTH * layout.scale).max(3.0)))
                        .h(px((canvas_node_height(node) * layout.scale).max(3.0)))
                        .rounded_sm()
                        .bg(if self.selected_ids.contains(&node.id) {
                            rgb(0x60a5fa)
                        } else if node.kind == "model" {
                            rgb(0x4c6f91)
                        } else {
                            rgb(0x8b6845)
                        }),
                );
            }
            let (viewport_left, viewport_top, viewport_width, viewport_height) =
                layout.viewport_rect(offset, zoom, (canvas_width, canvas_height));
            minimap_map = minimap_map.child(
                div()
                    .absolute()
                    .left(px(viewport_left))
                    .top(px(viewport_top))
                    .w(px(viewport_width))
                    .h(px(viewport_height))
                    .border_1()
                    .border_color(rgb(0xf4d35e)),
            );
            panel = panel.child(
                div()
                    .id("canvas-minimap")
                    .absolute()
                    .right(px(12.0))
                    .bottom(px(52.0))
                    .w(px(MINIMAP_PANEL_WIDTH))
                    .h(px(MINIMAP_PANEL_HEIGHT))
                    .rounded_md()
                    .border_1()
                    .border_color(rgb(0x42566b))
                    .bg(rgb(0x172330))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(
                        div()
                            .absolute()
                            .left(px(8.0))
                            .top(px(5.0))
                            .text_xs()
                            .text_color(rgb(0xaab7c4))
                            .child("Minimapa · clic para navegar"),
                    )
                    .child(minimap_map),
            );
        }
        panel = panel.child(
            div()
                .absolute()
                .left(px(12.0))
                .top(px(12.0))
                .p_1()
                .rounded_sm()
                .bg(rgb(0x111923))
                .text_size(px(10.0))
                .text_color(rgb(0xaab7c4))
                .child("Arrastra nodos · rueda: zoom · botón derecho/medio: desplazar · conecta desde los puertos"),
        );
        if self.show_yaml {
            let yaml = export_yaml(&self.workspace).unwrap_or_else(|error| error);
            panel = panel.child(
                div()
                    .id("yaml-preview")
                    .absolute()
                    .left(px(12.0))
                    .top(px(42.0))
                    .w(px(360.0))
                    .max_h(px(420.0))
                    .overflow_y_scroll()
                    .p_2()
                    .rounded_md()
                    .bg(rgb(0x0d1117))
                    .text_sm()
                    .child(yaml),
            );
        }

        panel.child(
            div()
                .absolute()
                .right(px(12.0))
                .bottom(px(12.0))
                .flex()
                .gap_1()
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .child(
                    action_button("Ajustar").on_click(cx.listener(|this, _, _, cx| {
                        this.fit_canvas(cx);
                    })),
                )
                .child(action_button("−").on_click(cx.listener(|this, _, _, cx| {
                    this.zoom_canvas_center(1.0 / 1.2, cx);
                })))
                .child(action_button("+").on_click(cx.listener(|this, _, _, cx| {
                    this.zoom_canvas_center(1.2, cx);
                }))),
        )
    }

    fn render_definition_text(
        &self,
        node_id: &str,
        path: Vec<String>,
        label: &str,
        value: String,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let target_node_id = node_id.to_string();
        let target_path = path.clone();
        action_button_with_id(
            format!(
                "definition-{}-{}",
                node_id,
                path.join("-").to_ascii_lowercase()
            ),
            &format!("{label}: {}", if value.is_empty() { "—" } else { &value }),
        )
        .on_click(cx.listener(move |this, _, window, cx| {
            this.start_edit(
                EditTarget::DefinitionText(target_node_id.clone(), target_path.clone()),
                value.clone(),
                window,
                cx,
            );
        }))
    }

    fn render_statement_editor(
        &mut self,
        node_id: &str,
        section_key: &str,
        body: &serde_yaml::Value,
        cx: &mut Context<Self>,
    ) -> Div {
        let Some(statements) = body.as_mapping() else {
            return div()
                .text_sm()
                .text_color(rgb(0xf0b95a))
                .child("El cuerpo no es un mapa de sentencias; se conserva sin modificar.");
        };
        let mut editor = div().flex().flex_col().gap_1();
        if statements.is_empty() {
            editor = editor.child(
                div()
                    .text_xs()
                    .text_color(rgb(0xaab7c4))
                    .child("Blueprint usará el comportamiento predeterminado."),
            );
        }
        for (key, value) in statements {
            let Some(statement_key) = key.as_str() else {
                continue;
            };
            let statement_type = statement_base_key(statement_key);
            let value_text = yaml_value_to_edit_text(value);
            let node_for_type = node_id.to_string();
            let section_for_type = section_key.to_string();
            let statement_for_type = statement_key.to_string();
            let node_for_value = node_id.to_string();
            let section_for_value = section_key.to_string();
            let statement_for_value = statement_key.to_string();
            let node_for_delete = node_id.to_string();
            let section_for_delete = section_key.to_string();
            let statement_for_delete = statement_key.to_string();
            let menu = SelectionMenu::ControllerStatementType(
                node_id.into(),
                section_key.into(),
                statement_key.into(),
            );
            let mut row = div()
                .flex()
                .gap_1()
                .child(
                    action_button_with_id(
                        format!("statement-{section_key}-{statement_key}-type"),
                        &format!("{statement_type} ▾"),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.toggle_selection_menu(
                            SelectionMenu::ControllerStatementType(
                                node_for_type.clone(),
                                section_for_type.clone(),
                                statement_for_type.clone(),
                            ),
                            cx,
                        );
                    })),
                )
                .child(
                    action_button_with_id(
                        format!("statement-{section_key}-{statement_key}-value"),
                        &format!("{}: {}", statement_type, value_text),
                    )
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.start_edit(
                            EditTarget::ControllerStatementValue(
                                node_for_value.clone(),
                                section_for_value.clone(),
                                statement_for_value.clone(),
                            ),
                            value_text.clone(),
                            window,
                            cx,
                        );
                    })),
                )
                .child(
                    action_button_with_id(
                        format!("statement-{section_key}-{statement_key}-delete"),
                        "×",
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.delete_controller_statement(
                            &node_for_delete,
                            &section_for_delete,
                            &statement_for_delete,
                            cx,
                        );
                    })),
                );
            if self.selection_menu.as_ref() == Some(&menu) {
                let mut options = div()
                    .id(element_id(format!(
                        "statement-{section_key}-{statement_key}-type-options"
                    )))
                    .h(px(150.0))
                    .flex()
                    .flex_col()
                    .gap_1()
                    .overflow_y_scroll()
                    .p_1()
                    .rounded_md()
                    .bg(rgb(0x111923));
                for kind in STATEMENT_TYPES {
                    let option_node = node_id.to_string();
                    let option_section = section_key.to_string();
                    let option_statement = statement_key.to_string();
                    options = options.child(
                        action_button_with_id(
                            format!("statement-{section_key}-{statement_key}-type-option-{kind}"),
                            kind,
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.select_controller_statement_type(
                                &option_node,
                                &option_section,
                                &option_statement,
                                kind,
                                cx,
                            );
                        })),
                    );
                }
                row = div().flex().flex_col().gap_1().child(row).child(options);
            }
            editor = editor.child(row);
        }
        let add_node = node_id.to_string();
        let add_section = section_key.to_string();
        editor.child(
            action_button_with_id(format!("statement-{section_key}-add"), "+ Sentencia").on_click(
                cx.listener(move |this, _, _, cx| {
                    this.add_controller_statement(&add_node, &add_section, cx);
                }),
            ),
        )
    }

    fn render_controller_method(
        &mut self,
        node_id: &str,
        method: &str,
        body: &serde_yaml::Value,
        cx: &mut Context<Self>,
    ) -> Div {
        let method_for_edit = method.to_string();
        let method_for_delete = method.to_string();
        let edit_node_id = node_id.to_string();
        let delete_node_id = node_id.to_string();
        let mut card = div()
            .flex()
            .flex_col()
            .gap_1()
            .p_2()
            .rounded_md()
            .bg(rgb(0x202b37))
            .child(
                div()
                    .flex()
                    .justify_between()
                    .child(
                        action_button_with_id(
                            format!("controller-method-{method}-name"),
                            &format!("Método: {method}"),
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit(
                                    EditTarget::ControllerMethodName(
                                        edit_node_id.clone(),
                                        method_for_edit.clone(),
                                    ),
                                    method_for_edit.clone(),
                                    window,
                                    cx,
                                );
                            },
                        )),
                    )
                    .child(
                        action_button_with_id(
                            format!("controller-method-{method}-delete"),
                            "Eliminar",
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.delete_controller_method(&delete_node_id, &method_for_delete, cx);
                        })),
                    ),
            );
        if body.as_mapping().is_some() {
            card = card.child(self.render_statement_editor(node_id, method, body, cx));
        } else {
            card = card.child(
                div()
                    .text_xs()
                    .text_color(rgb(0xf0b95a))
                    .child("El cuerpo YAML no es un mapa de sentencias y se conserva."),
            );
        }
        card
    }

    fn render_inspector(
        &mut self,
        selected: Option<&Node>,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let panel = div()
            .id("inspector-panel")
            .w(px(330.0))
            .h_full()
            .flex_none()
            .overflow_y_scroll()
            .rounded_md()
            .bg(rgb(0x19212b));
        let mut content = div()
            .flex()
            .flex_col()
            .gap_2()
            .p_3()
            .child(div().text_lg().child("Inspector"));
        let Some(node) = selected else {
            return panel.child(content.child("Selecciona un nodo para editarlo."));
        };
        let id = node.id.clone();
        let node_name = node.data.name.clone();
        let kind = node.kind.clone();
        let group_name = node
            .data
            .group
            .clone()
            .unwrap_or_else(|| "Sin grupo".into());
        let displayed_node_name = if self.is_editing(&EditTarget::NodeName(node.id.clone())) {
            format!("Nombre: {}", self.input_buffer)
        } else {
            format!("Nombre: {node_name}")
        };
        content =
            content
                .child(
                    div()
                        .text_sm()
                        .text_color(rgb(0xaab7c4))
                        .child(format!("{} · {}", kind, id)),
                )
                .child(
                    action_button_with_id("inspector-node-name", &displayed_node_name).on_click(
                        cx.listener(move |this, _, window, cx| {
                            this.start_edit(
                                EditTarget::NodeName(id.clone()),
                                node_name.clone(),
                                window,
                                cx,
                            );
                        }),
                    ),
                )
                .child(div().child(format!("Grupo: {group_name}")))
                .child(
                    div()
                        .flex()
                        .gap_1()
                        .child(action_button("Mover ←").on_click(
                            cx.listener(|this, _, _, cx| this.move_selected(-40.0, 0.0, cx)),
                        ))
                        .child(action_button("→").on_click(
                            cx.listener(|this, _, _, cx| this.move_selected(40.0, 0.0, cx)),
                        ))
                        .child(action_button("↑").on_click(
                            cx.listener(|this, _, _, cx| this.move_selected(0.0, -40.0, cx)),
                        ))
                        .child(action_button("↓").on_click(
                            cx.listener(|this, _, _, cx| this.move_selected(0.0, 40.0, cx)),
                        )),
                );

        if node.kind == "model" {
            let node_id = node.id.clone();
            let primary_key = model_primary_key(&node.data.definition);
            let primary_key_label = PRIMARY_KEY_OPTIONS
                .iter()
                .find(|(value, _)| *value == primary_key)
                .map(|(_, label)| *label)
                .unwrap_or("Default bigIncrements id");
            let mut identity = div()
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .bg(rgb(0x202b37))
                .child(div().text_lg().child("Identidad"))
                .child(
                    action_button_with_id(
                        format!("model-{}-primary-key", node.id),
                        &format!("Clave primaria: {primary_key_label} ▾"),
                    )
                    .on_click(cx.listener({
                        let node_id = node.id.clone();
                        move |this, _, _, cx| {
                            this.toggle_selection_menu(
                                SelectionMenu::ModelPrimaryKey(node_id.clone()),
                                cx,
                            );
                        }
                    })),
                );
            if self.selection_menu == Some(SelectionMenu::ModelPrimaryKey(node.id.clone())) {
                let mut options = div()
                    .id(element_id(format!("model-{}-primary-key-options", node.id)))
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_1()
                    .rounded_md()
                    .bg(rgb(0x111923));
                for (value, label) in PRIMARY_KEY_OPTIONS {
                    let option_node = node.id.clone();
                    options = options.child(
                        action_button_with_id(
                            format!("model-{}-primary-key-option-{value}", node.id),
                            label,
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.set_model_primary_key(&option_node, value, cx);
                        })),
                    );
                }
                identity = identity.child(options);
            }
            for (setting, enabled) in [
                (
                    ModelSetting::Timestamps,
                    model_timestamps_enabled(&node.data.definition),
                ),
                (
                    ModelSetting::SoftDeletes,
                    model_soft_deletes_enabled(&node.data.definition),
                ),
                (ModelSetting::Seeder, node.data.seeder),
            ] {
                let toggle_node = node.id.clone();
                identity = identity.child(
                    action_button_with_id(
                        format!("model-{}-setting-{}", node.id, setting.label()),
                        &format!(
                            "{} {}",
                            if enabled { "[x]" } else { "[ ]" },
                            setting.label()
                        ),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.set_model_toggle(&toggle_node, setting, !enabled, cx);
                    })),
                );
            }
            content = content.child(identity);

            let meta_id = node.id.clone();
            let mut model_meta = div()
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .bg(rgb(0x202b37))
                .child(div().text_lg().child("Meta del modelo"));
            for (key, label) in [
                ("table", "Tabla"),
                ("connection", "Conexión"),
                ("plural", "Plural"),
                ("extends", "Extends"),
                ("traits", "Traits"),
                ("implements", "Implements"),
            ] {
                model_meta = model_meta.child(self.render_definition_text(
                    &meta_id,
                    vec!["meta".into(), key.into()],
                    label,
                    definition_meta_text(&node.data.definition, key),
                    cx,
                ));
            }
            let pivot_node = node.id.clone();
            let pivot_enabled = definition_meta_bool(&node.data.definition, "pivot");
            model_meta = model_meta
                .child(
                    action_button_with_id(
                        format!("model-{}-meta-pivot", node.id),
                        &format!("{} Pivot model", if pivot_enabled { "[x]" } else { "[ ]" }),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.set_model_pivot(&pivot_node, !pivot_enabled, cx);
                    })),
                )
                .child(
                    action_button_with_id(
                        format!("model-{}-indexes", node.id),
                        &format!(
                            "Indexes YAML: {}",
                            node.data
                                .definition
                                .as_mapping()
                                .and_then(|definition| mapping_get(definition, "indexes"))
                                .map(yaml_value_to_edit_text)
                                .unwrap_or_else(|| "—".into())
                        ),
                    )
                    .on_click(cx.listener({
                        let node_id = node.id.clone();
                        let current = node
                            .data
                            .definition
                            .as_mapping()
                            .and_then(|definition| mapping_get(definition, "indexes"))
                            .map(yaml_value_to_edit_text)
                            .unwrap_or_default();
                        move |this, _, window, cx| {
                            this.start_edit(
                                EditTarget::DefinitionYaml(node_id.clone(), "indexes".into()),
                                current.clone(),
                                window,
                                cx,
                            );
                        }
                    })),
                );
            content = content.child(model_meta);
            content = content.child(
                div()
                    .flex()
                    .justify_between()
                    .child(div().text_lg().child("Campos"))
                    .child(action_button("+ Campo").on_click(cx.listener(
                        move |this, _, _, cx| {
                            this.add_column(&node_id, cx);
                        },
                    ))),
            );
            for column in &node.data.columns {
                let node_id = node.id.clone();
                let column_id = column.id.clone();
                let delete_node_id = node.id.clone();
                let delete_column_id = column.id.clone();
                let column_name = column.name.clone();
                let parts = parse_column_definition(&column.definition);
                let raw_definition = serde_yaml::to_string(&column.definition)
                    .unwrap_or_else(|_| "?".into())
                    .trim()
                    .to_string();
                let attributes = parts.attributes.clone();
                let default = parts
                    .default
                    .as_deref()
                    .map(unquote_column_value)
                    .unwrap_or_default();
                let comment = parts
                    .comment
                    .as_deref()
                    .map(unquote_column_value)
                    .unwrap_or_default();
                let extras = parts.extras.join(" ");
                let type_node_id = node.id.clone();
                let type_column_id = column.id.clone();
                let attributes_node_id = node.id.clone();
                let attributes_column_id = column.id.clone();
                let default_node_id = node.id.clone();
                let default_column_id = column.id.clone();
                let comment_node_id = node.id.clone();
                let comment_column_id = column.id.clone();
                let raw_node_id = node.id.clone();
                let raw_column_id = column.id.clone();
                let mut card = div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .rounded_md()
                    .bg(rgb(0x202b37))
                    .child(
                        div()
                            .flex()
                            .gap_1()
                            .child(
                                action_button_with_id(
                                    format!("column-{}-name", column.id),
                                    &column.name,
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.start_edit(
                                            EditTarget::ColumnName(
                                                node_id.clone(),
                                                column_id.clone(),
                                            ),
                                            column_name.clone(),
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(
                                    format!("column-{}-type", column.id),
                                    &format!("{} ▾", parts.kind),
                                )
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.toggle_selection_menu(
                                            SelectionMenu::ColumnType(
                                                type_node_id.clone(),
                                                type_column_id.clone(),
                                            ),
                                            cx,
                                        );
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(format!("column-{}-delete", column.id), "×")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        if let Some(node) = this
                                            .workspace
                                            .nodes
                                            .iter_mut()
                                            .find(|node| node.id == delete_node_id)
                                        {
                                            node.data
                                                .columns
                                                .retain(|column| column.id != delete_column_id);
                                            this.status = "Campo eliminado.".into();
                                            this.persist();
                                            cx.notify();
                                        }
                                    })),
                            ),
                    )
                    .child(
                        action_button_with_id(
                            format!("column-{}-attributes", column.id),
                            &format!(
                                "Atributos: {}",
                                if attributes.is_empty() {
                                    "—"
                                } else {
                                    &attributes
                                }
                            ),
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit(
                                    EditTarget::ColumnAttributes(
                                        attributes_node_id.clone(),
                                        attributes_column_id.clone(),
                                    ),
                                    attributes.clone(),
                                    window,
                                    cx,
                                );
                            },
                        )),
                    )
                    .child(
                        div()
                            .flex()
                            .gap_1()
                            .child(
                                action_button_with_id(
                                    format!("column-{}-default", column.id),
                                    &format!(
                                        "Default: {}",
                                        if default.is_empty() { "—" } else { &default }
                                    ),
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.start_edit(
                                            EditTarget::ColumnDefault(
                                                default_node_id.clone(),
                                                default_column_id.clone(),
                                            ),
                                            default.clone(),
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            )
                            .child(
                                action_button_with_id(
                                    format!("column-{}-comment", column.id),
                                    &format!(
                                        "Comentario: {}",
                                        if comment.is_empty() { "—" } else { &comment }
                                    ),
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.start_edit(
                                            EditTarget::ColumnComment(
                                                comment_node_id.clone(),
                                                comment_column_id.clone(),
                                            ),
                                            comment.clone(),
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            ),
                    );
                for (flag, enabled) in [
                    (ColumnFlag::Nullable, parts.nullable),
                    (ColumnFlag::Unique, parts.unique),
                    (ColumnFlag::Index, parts.index),
                    (ColumnFlag::Unsigned, parts.unsigned),
                    (ColumnFlag::Primary, parts.primary),
                    (ColumnFlag::UseCurrent, parts.use_current),
                ] {
                    let flag_node_id = node.id.clone();
                    let flag_column_id = column.id.clone();
                    card = card.child(
                        action_button_with_id(
                            format!("column-{}-flag-{}", column.id, flag.label()),
                            &format!("{} {}", if enabled { "[x]" } else { "[ ]" }, flag.label()),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.toggle_column_flag(&flag_node_id, &flag_column_id, flag, cx);
                        })),
                    );
                }
                let extras_node_id = node.id.clone();
                let extras_column_id = column.id.clone();
                card = card
                    .child(
                        action_button_with_id(
                            format!("column-{}-extras", column.id),
                            &format!(
                                "Cláusulas extra: {}",
                                if extras.is_empty() { "—" } else { &extras }
                            ),
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit(
                                    EditTarget::ColumnExtras(
                                        extras_node_id.clone(),
                                        extras_column_id.clone(),
                                    ),
                                    extras.clone(),
                                    window,
                                    cx,
                                );
                            },
                        )),
                    )
                    .child(
                        action_button_with_id(
                            format!("column-{}-raw-yaml", column.id),
                            "Editar definición YAML completa",
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit(
                                    EditTarget::ColumnDefinition(
                                        raw_node_id.clone(),
                                        raw_column_id.clone(),
                                    ),
                                    raw_definition.clone(),
                                    window,
                                    cx,
                                );
                            },
                        )),
                    );
                if self.selection_menu
                    == Some(SelectionMenu::ColumnType(
                        node.id.clone(),
                        column.id.clone(),
                    ))
                {
                    let mut options = div()
                        .id(element_id(format!("column-{}-type-options", column.id)))
                        .h(px(180.0))
                        .flex()
                        .flex_col()
                        .gap_1()
                        .overflow_y_scroll()
                        .p_1()
                        .rounded_md()
                        .bg(rgb(0x111923));
                    for kind in COLUMN_TYPES {
                        let option_node_id = node.id.clone();
                        let option_column_id = column.id.clone();
                        options = options.child(
                            action_button_with_id(
                                format!("column-{}-type-option-{kind}", column.id),
                                kind,
                            )
                            .on_click(cx.listener(
                                move |this, _, _, cx| {
                                    this.select_column_type(
                                        &option_node_id,
                                        &option_column_id,
                                        kind,
                                        cx,
                                    );
                                },
                            )),
                        );
                    }
                    card = card.child(options);
                }
                content = content.child(card);
            }

            let node_id = node.id.clone();
            content = content.child(
                div()
                    .flex()
                    .justify_between()
                    .child(div().text_lg().child("Relaciones"))
                    .child(action_button("+ Relación").on_click(cx.listener(
                        move |this, _, _, cx| {
                            this.add_relationship(&node_id, cx);
                        },
                    ))),
            );
            for relationship in &node.data.relationships {
                content = content.child(self.render_relationship(node, relationship, cx));
            }
        } else {
            let selected_model_id = node.data.model_id.clone();
            let linked_name = node
                .data
                .model_id
                .as_deref()
                .and_then(|model_id| {
                    self.workspace
                        .nodes
                        .iter()
                        .find(|model| model.id == model_id)
                })
                .map(|model| model.data.name.as_str())
                .unwrap_or("sin modelo");
            let controller_id = node.id.clone();
            let mut controller_panel = div()
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .bg(rgb(0x202b37))
                .child(div().text_lg().child("Identidad"));
            let toggle_controller_id = controller_id.clone();
            controller_panel = controller_panel.child(
                action_button_with_id(
                    format!("controller-{}-model", node.id),
                    &format!("Modelo asociado: {linked_name} ▾"),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.toggle_selection_menu(
                        SelectionMenu::ControllerModel(toggle_controller_id.clone()),
                        cx,
                    );
                })),
            );
            if self.selection_menu == Some(SelectionMenu::ControllerModel(controller_id.clone())) {
                let clear_controller_id = controller_id.clone();
                let mut options = div()
                    .id(element_id(format!("controller-{}-model-options", node.id)))
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_1()
                    .rounded_md()
                    .bg(rgb(0x111923))
                    .child(
                        action_button_with_id(
                            format!("controller-{}-model-none", node.id),
                            "Sin modelo",
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.select_controller_model(&clear_controller_id, None, cx);
                        })),
                    );
                for model in self
                    .workspace
                    .nodes
                    .iter()
                    .filter(|candidate| candidate.kind == "model")
                {
                    let option_id = model.id.clone();
                    let action_node_id = node.id.clone();
                    let is_selected = selected_model_id.as_deref() == Some(model.id.as_str());
                    options = options.child(
                        action_button_with_id(
                            format!("controller-{}-model-option-{}", node.id, model.id),
                            &format!("{}{}", if is_selected { "✓ " } else { "" }, model.data.name),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.select_controller_model(
                                &action_node_id,
                                Some(option_id.clone()),
                                cx,
                            );
                        })),
                    );
                }
                controller_panel = controller_panel.child(options);
            }
            content = content.child(controller_panel);

            let kind = controller_kind(&node.data.definition);
            let kind_node_id = node.id.clone();
            let mut kind_panel = div()
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .bg(rgb(0x202b37))
                .child(div().text_lg().child("Tipo de controlador"))
                .child(
                    action_button_with_id(
                        format!("controller-{}-kind", node.id),
                        &format!(
                            "{} ▾",
                            CONTROLLER_KINDS
                                .iter()
                                .find(|(value, _)| *value == kind)
                                .map(|(_, label)| *label)
                                .unwrap_or("Custom methods")
                        ),
                    )
                    .on_click(cx.listener({
                        let node_id = kind_node_id.clone();
                        move |this, _, _, cx| {
                            this.toggle_selection_menu(
                                SelectionMenu::ControllerKind(node_id.clone()),
                                cx,
                            );
                        }
                    })),
                );
            if self.selection_menu == Some(SelectionMenu::ControllerKind(node.id.clone())) {
                let mut options = div()
                    .id(element_id(format!("controller-{}-kind-options", node.id)))
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_1()
                    .rounded_md()
                    .bg(rgb(0x111923));
                for (value, label) in CONTROLLER_KINDS {
                    let option_node = kind_node_id.clone();
                    options = options.child(
                        action_button_with_id(
                            format!("controller-{}-kind-option-{value}", node.id),
                            label,
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.set_controller_kind(&option_node, value, cx);
                        })),
                    );
                }
                kind_panel = kind_panel.child(options);
            }
            content = content.child(kind_panel);

            if kind == "web" || kind == "api" {
                let actions = if kind == "api" {
                    API_ACTIONS
                } else {
                    WEB_ACTIONS
                };
                let enabled_actions = resource_actions(&node.data.definition, kind);
                let mut resource_panel = div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .rounded_md()
                    .bg(rgb(0x202b37))
                    .child(div().text_lg().child("Acciones de recurso"));
                for action in actions {
                    let action_enabled = enabled_actions
                        .iter()
                        .any(|enabled| enabled.eq_ignore_ascii_case(action));
                    let action_node_id = node.id.clone();
                    let mut action_card = div().flex().flex_col().gap_1().child(
                        action_button_with_id(
                            format!("controller-{}-action-{action}", node.id),
                            &format!("{} {action}", if action_enabled { "[x]" } else { "[ ]" }),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.toggle_resource_action(
                                &action_node_id,
                                kind,
                                action,
                                !action_enabled,
                                cx,
                            );
                        })),
                    );
                    let section_key = controller_action_key(action);
                    if let Some(body) = node
                        .data
                        .definition
                        .as_mapping()
                        .and_then(|definition| mapping_get(definition, section_key))
                    {
                        action_card = action_card.child(self.render_statement_editor(
                            &node.id,
                            section_key,
                            body,
                            cx,
                        ));
                    } else if action_enabled {
                        action_card = action_card.child(
                            action_button_with_id(
                                format!("controller-{}-action-{action}-customize", node.id),
                                "Personalizar sentencias",
                            )
                            .on_click(cx.listener({
                                let action_node_id = node.id.clone();
                                let section_key = section_key.to_string();
                                move |this, _, _, cx| {
                                    this.add_controller_statement(
                                        &action_node_id,
                                        &section_key,
                                        cx,
                                    );
                                }
                            })),
                        );
                    }
                    resource_panel = resource_panel.child(action_card);
                }
                content = content.child(resource_panel);
            } else if kind == "invokable" {
                let invokable = node
                    .data
                    .definition
                    .as_mapping()
                    .and_then(|definition| mapping_get(definition, "invokable"));
                let mut invokable_panel = div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .rounded_md()
                    .bg(rgb(0x202b37))
                    .child(div().text_lg().child("__invoke"));
                if let Some(body) = invokable
                    && body.as_mapping().is_some()
                {
                    invokable_panel = invokable_panel
                        .child(self.render_statement_editor(&node.id, "invokable", body, cx))
                        .child(
                            action_button_with_id(
                                format!("controller-{}-invoke-reset", node.id),
                                "Restablecer a predeterminado",
                            )
                            .on_click(cx.listener({
                                let node_id = node.id.clone();
                                move |this, _, _, cx| {
                                    this.reset_controller_invokable(&node_id, cx);
                                }
                            })),
                        );
                } else {
                    invokable_panel = invokable_panel
                        .child(div().text_sm().child(
                            "Emite invokable: true; Blueprint utiliza el comportamiento predeterminado.",
                        ))
                        .child(
                            action_button_with_id(
                                format!("controller-{}-invoke-customize", node.id),
                                "Personalizar __invoke",
                            )
                            .on_click(cx.listener({
                                let node_id = node.id.clone();
                                move |this, _, _, cx| {
                                    this.add_controller_statement(&node_id, "invokable", cx);
                                }
                            })),
                        );
                }
                content = content.child(invokable_panel);
            } else {
                let mut methods_panel = div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .rounded_md()
                    .bg(rgb(0x202b37))
                    .child(
                        div()
                            .flex()
                            .justify_between()
                            .child(div().text_lg().child("Métodos personalizados"))
                            .child(
                                action_button_with_id(
                                    format!("controller-{}-method-add", node.id),
                                    "+ Método",
                                )
                                .on_click(cx.listener({
                                    let node_id = node.id.clone();
                                    move |this, _, _, cx| this.add_controller_method(&node_id, cx)
                                })),
                            ),
                    );
                if let Some(definition) = node.data.definition.as_mapping() {
                    for (key, body) in definition {
                        let Some(method) = key.as_str() else {
                            continue;
                        };
                        if ["meta", "resource", "invokable"]
                            .iter()
                            .any(|reserved| method.eq_ignore_ascii_case(reserved))
                        {
                            continue;
                        }
                        methods_panel = methods_panel
                            .child(self.render_controller_method(&node.id, method, body, cx));
                    }
                }
                content = content.child(methods_panel);
            }

            let mut meta_panel = div()
                .flex()
                .flex_col()
                .gap_1()
                .p_2()
                .rounded_md()
                .bg(rgb(0x202b37))
                .child(div().text_lg().child("Meta del controlador"));
            let policies_enabled = definition_meta_bool(&node.data.definition, "policies");
            let policies_node = node.id.clone();
            meta_panel = meta_panel.child(
                action_button_with_id(
                    format!("controller-{}-meta-policies", node.id),
                    &format!(
                        "{} Generar policy",
                        if policies_enabled { "[x]" } else { "[ ]" }
                    ),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set_controller_policies(&policies_node, !policies_enabled, cx);
                })),
            );
            for (key, label) in [
                ("parent", "Modelo padre"),
                ("store", "Store"),
                ("extends", "Extends"),
                ("traits", "Traits"),
                ("implements", "Implements"),
            ] {
                meta_panel = meta_panel.child(self.render_definition_text(
                    &node.id,
                    vec!["meta".into(), key.into()],
                    label,
                    definition_meta_text(&node.data.definition, key),
                    cx,
                ));
            }
            content = content.child(meta_panel);
        }

        content = content
            .child(div().text_sm().text_color(rgb(0xaab7c4)).child(format!(
                "Posición: {}, {}",
                node.position.x, node.position.y
            )))
            .child(
                action_button("Eliminar nodo(s)")
                    .on_click(cx.listener(|this, _, _, cx| this.remove_selected(cx))),
            );
        panel.child(content)
    }

    fn render_relationship(
        &mut self,
        node: &Node,
        relationship: &Relationship,
        cx: &mut Context<Self>,
    ) -> Div {
        let node_id = node.id.clone();
        let relationship_id = relationship.id.clone();
        let type_menu_node = node.id.clone();
        let type_menu_relationship = relationship.id.clone();
        let target_menu_node = node.id.clone();
        let target_menu_relationship = relationship.id.clone();
        let delete_node = node.id.clone();
        let delete_id = relationship.id.clone();
        let edit_node = node.id.clone();
        let edit_id = relationship.id.clone();
        let target = relationship.target.clone();
        let type_menu = SelectionMenu::RelationshipType(node.id.clone(), relationship.id.clone());
        let target_menu =
            SelectionMenu::RelationshipTarget(node.id.clone(), relationship.id.clone());
        let mut card = div()
            .flex()
            .flex_col()
            .gap_1()
            .p_2()
            .rounded_md()
            .bg(rgb(0x202b37))
            .child(
                action_button_with_id(
                    format!("relationship-{}-type", relationship.id),
                    &format!("Tipo: {} ▾", relationship.kind),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.toggle_selection_menu(
                        SelectionMenu::RelationshipType(
                            type_menu_node.clone(),
                            type_menu_relationship.clone(),
                        ),
                        cx,
                    );
                })),
            )
            .child(
                div()
                    .flex()
                    .gap_1()
                    .child(
                        action_button_with_id(
                            format!("relationship-{}-target", relationship.id),
                            &format!("Destino: {target} ▾"),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.toggle_selection_menu(
                                SelectionMenu::RelationshipTarget(
                                    target_menu_node.clone(),
                                    target_menu_relationship.clone(),
                                ),
                                cx,
                            );
                        })),
                    )
                    .child(
                        action_button_with_id(
                            format!("relationship-{}-edit", relationship.id),
                            "Editar",
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit(
                                    EditTarget::RelationshipTarget(
                                        edit_node.clone(),
                                        edit_id.clone(),
                                    ),
                                    target.clone(),
                                    window,
                                    cx,
                                );
                            },
                        )),
                    )
                    .child(
                        action_button_with_id(
                            format!("relationship-{}-delete", relationship.id),
                            "Eliminar",
                        )
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.delete_relationship(&delete_node, &delete_id, cx);
                        })),
                    ),
            )
            .child(
                div()
                    .text_xs()
                    .text_color(rgb(0x8493a2))
                    .child(format!("Desde {node_id}: {relationship_id}")),
            );

        if self.selection_menu == Some(type_menu) {
            let mut options = div()
                .id(element_id(format!(
                    "relationship-{}-type-options",
                    relationship.id
                )))
                .flex()
                .flex_col()
                .gap_1()
                .p_1()
                .rounded_md()
                .bg(rgb(0x111923));
            for kind in RELATIONSHIP_TYPES {
                let option_node = node.id.clone();
                let option_relationship = relationship.id.clone();
                options = options.child(
                    action_button_with_id(
                        format!("relationship-{}-type-option-{kind}", relationship.id),
                        kind,
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select_relationship_type(&option_node, &option_relationship, kind, cx);
                    })),
                );
            }
            card = card.child(options);
        }
        if self.selection_menu == Some(target_menu) {
            let mut options = div()
                .id(element_id(format!(
                    "relationship-{}-target-options",
                    relationship.id
                )))
                .flex()
                .flex_col()
                .gap_1()
                .p_1()
                .rounded_md()
                .bg(rgb(0x111923));
            let models = self
                .workspace
                .nodes
                .iter()
                .filter(|candidate| candidate.kind == "model" && candidate.id != node.id)
                .map(|model| (model.id.clone(), model.data.name.clone()))
                .collect::<Vec<_>>();
            if models.is_empty() {
                options = options.child("Agrega otro modelo para elegir un destino.");
            }
            for (_, model_name) in models {
                let option_node = node.id.clone();
                let option_relationship = relationship.id.clone();
                let selected_name = model_name.clone();
                options = options.child(
                    action_button_with_id(
                        format!(
                            "relationship-{}-target-option-{}",
                            relationship.id, model_name
                        ),
                        &model_name,
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select_relationship_target(
                            &option_node,
                            &option_relationship,
                            &selected_name,
                            cx,
                        );
                    })),
                );
            }
            card = card.child(options);
        }
        card
    }

    fn render_status_bar(&self) -> Div {
        let edit = self.editing.as_ref().map(|_| {
            div()
                .flex()
                .items_center()
                .gap_2()
                .p_2()
                .bg(rgb(0x223347))
                .child(format!("Entrada: {}", self.input_buffer))
        });
        let status = div()
            .p_2()
            .text_sm()
            .text_color(rgb(0xaab7c4))
            .child(format!("{} · autosave local habilitado", self.status));
        let mut bar = div()
            .flex()
            .flex_col()
            .border_t_1()
            .border_color(rgb(0x303942))
            .child(status);
        if let Some(edit) = edit {
            bar = bar.child(edit);
        }
        bar
    }

    fn is_editing(&self, target: &EditTarget) -> bool {
        match (self.editing.as_ref(), target) {
            (Some(EditTarget::ProjectName), EditTarget::ProjectName) => true,
            (Some(EditTarget::NodeName(left)), EditTarget::NodeName(right)) => left == right,
            (Some(EditTarget::GroupName(left)), EditTarget::GroupName(right))
            | (Some(EditTarget::GroupClass(left)), EditTarget::GroupClass(right)) => left == right,
            (
                Some(EditTarget::ColumnName(left_node, left_column)),
                EditTarget::ColumnName(right_node, right_column),
            )
            | (
                Some(EditTarget::ColumnDefinition(left_node, left_column)),
                EditTarget::ColumnDefinition(right_node, right_column),
            )
            | (
                Some(EditTarget::ColumnAttributes(left_node, left_column)),
                EditTarget::ColumnAttributes(right_node, right_column),
            )
            | (
                Some(EditTarget::ColumnDefault(left_node, left_column)),
                EditTarget::ColumnDefault(right_node, right_column),
            )
            | (
                Some(EditTarget::ColumnComment(left_node, left_column)),
                EditTarget::ColumnComment(right_node, right_column),
            )
            | (
                Some(EditTarget::ColumnExtras(left_node, left_column)),
                EditTarget::ColumnExtras(right_node, right_column),
            )
            | (
                Some(EditTarget::RelationshipTarget(left_node, left_column)),
                EditTarget::RelationshipTarget(right_node, right_column),
            ) => left_node == right_node && left_column == right_column,
            (
                Some(EditTarget::DefinitionText(left_node, left_path)),
                EditTarget::DefinitionText(right_node, right_path),
            ) => left_node == right_node && left_path == right_path,
            (
                Some(EditTarget::DefinitionYaml(left_node, left_key)),
                EditTarget::DefinitionYaml(right_node, right_key),
            ) => left_node == right_node && left_key == right_key,
            (
                Some(EditTarget::ControllerStatementValue(left_node, left_section, left_statement)),
                EditTarget::ControllerStatementValue(right_node, right_section, right_statement),
            ) => {
                left_node == right_node
                    && left_section == right_section
                    && left_statement == right_statement
            }
            (
                Some(EditTarget::ControllerMethodName(left_node, left_method)),
                EditTarget::ControllerMethodName(right_node, right_method),
            ) => left_node == right_node && left_method == right_method,
            _ => false,
        }
    }
}

fn canvas_node_height(node: &Node) -> f32 {
    let preview_rows = if node.kind == "model" {
        node.data.columns.len().max(1)
            + usize::from(!node.data.relationships.is_empty())
            + usize::from(node.data.group.is_some())
    } else {
        usize::from(node.data.group.is_some())
    };
    68.0 + preview_rows as f32 * 17.0
}

fn update_canvas_selection(
    selected_ids: &mut HashSet<String>,
    id: &str,
    multi_select: bool,
    toggle: bool,
) {
    if toggle && selected_ids.contains(id) {
        selected_ids.remove(id);
    } else if multi_select || toggle {
        selected_ids.insert(id.to_string());
    } else {
        selected_ids.clear();
        selected_ids.insert(id.to_string());
    }
}

#[derive(Clone, Copy)]
enum ColumnFlag {
    Nullable,
    Unique,
    Index,
    Unsigned,
    Primary,
    UseCurrent,
}

impl ColumnFlag {
    fn label(self) -> &'static str {
        match self {
            Self::Nullable => "nullable",
            Self::Unique => "unique",
            Self::Index => "index",
            Self::Unsigned => "unsigned",
            Self::Primary => "primary",
            Self::UseCurrent => "useCurrent",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ModelSetting {
    Timestamps,
    SoftDeletes,
    Seeder,
}

impl ModelSetting {
    fn label(self) -> &'static str {
        match self {
            Self::Timestamps => "timestamps",
            Self::SoftDeletes => "soft deletes",
            Self::Seeder => "seeder",
        }
    }
}

fn set_model_primary_key_definition(definition: &mut serde_yaml::Mapping, value: &str) {
    match value {
        "default" => mapping_remove(definition, "id"),
        "none" => mapping_set(definition, "id", serde_yaml::Value::Bool(false)),
        "uuid" | "ulid" | "increments" => mapping_set(
            definition,
            "id",
            serde_yaml::Value::String(format!("{value} primary")),
        ),
        _ => {}
    }
}

fn set_model_definition_toggle(
    definition: &mut serde_yaml::Mapping,
    setting: ModelSetting,
    enabled: bool,
) {
    match setting {
        ModelSetting::Timestamps => {
            mapping_remove(definition, "timestampsTz");
            if enabled {
                mapping_remove(definition, "timestamps");
            } else {
                mapping_set(definition, "timestamps", serde_yaml::Value::Bool(false));
            }
        }
        ModelSetting::SoftDeletes => {
            if enabled {
                if mapping_get(definition, "softDeletes").is_none()
                    && mapping_get(definition, "softDeletesTz").is_none()
                {
                    mapping_set(definition, "softDeletes", serde_yaml::Value::Bool(true));
                }
            } else {
                mapping_remove(definition, "softDeletes");
                mapping_remove(definition, "softDeletesTz");
            }
        }
        ModelSetting::Seeder => {}
    }
}

fn mapping_key(mapping: &serde_yaml::Mapping, key: &str) -> Option<serde_yaml::Value> {
    mapping
        .keys()
        .find(|candidate| {
            candidate
                .as_str()
                .is_some_and(|candidate| candidate.eq_ignore_ascii_case(key))
        })
        .cloned()
}

fn mapping_get<'a>(mapping: &'a serde_yaml::Mapping, key: &str) -> Option<&'a serde_yaml::Value> {
    mapping_key(mapping, key).and_then(|key| mapping.get(&key))
}

fn mapping_set(mapping: &mut serde_yaml::Mapping, key: &str, value: serde_yaml::Value) {
    if let Some(existing) = mapping_key(mapping, key) {
        mapping.remove(&existing);
    }
    mapping.insert(serde_yaml::Value::String(key.into()), value);
}

fn mapping_remove(mapping: &mut serde_yaml::Mapping, key: &str) {
    if let Some(existing) = mapping_key(mapping, key) {
        mapping.remove(&existing);
    }
}

fn set_mapping_path(
    mapping: &mut serde_yaml::Mapping,
    path: &[String],
    value: Option<serde_yaml::Value>,
) {
    let Some((head, tail)) = path.split_first() else {
        return;
    };
    if tail.is_empty() {
        if let Some(value) = value {
            mapping_set(mapping, head, value);
        } else {
            mapping_remove(mapping, head);
        }
        return;
    }

    let Some(existing_key) = mapping_key(mapping, head) else {
        if value.is_none() {
            return;
        }
        mapping_set(
            mapping,
            head,
            serde_yaml::Value::Mapping(serde_yaml::Mapping::new()),
        );
        return set_mapping_path(
            mapping
                .get_mut(serde_yaml::Value::String(head.clone()))
                .and_then(serde_yaml::Value::as_mapping_mut)
                .expect("inserted metadata is a map"),
            tail,
            value,
        );
    };
    let Some(child) = mapping
        .get_mut(&existing_key)
        .and_then(serde_yaml::Value::as_mapping_mut)
    else {
        if value.is_none() {
            return;
        }
        mapping_set(
            mapping,
            head,
            serde_yaml::Value::Mapping(serde_yaml::Mapping::new()),
        );
        return set_mapping_path(
            mapping
                .get_mut(serde_yaml::Value::String(head.clone()))
                .and_then(serde_yaml::Value::as_mapping_mut)
                .expect("inserted metadata is a map"),
            tail,
            value,
        );
    };
    set_mapping_path(child, tail, value);
    if child.is_empty() {
        mapping_remove(mapping, head);
    }
}

fn yaml_value_to_edit_text(value: &serde_yaml::Value) -> String {
    match value {
        serde_yaml::Value::String(value) => value.clone(),
        value => serde_json::to_string(value).unwrap_or_else(|_| {
            serde_yaml::to_string(value)
                .unwrap_or_default()
                .trim()
                .to_string()
        }),
    }
}

fn model_primary_key(definition: &serde_yaml::Value) -> &'static str {
    let Some(mapping) = definition.as_mapping() else {
        return "default";
    };
    match mapping_get(mapping, "id") {
        Some(serde_yaml::Value::Bool(false)) => "none",
        Some(serde_yaml::Value::String(value)) if value.to_ascii_lowercase().contains("uuid") => {
            "uuid"
        }
        Some(serde_yaml::Value::String(value)) if value.to_ascii_lowercase().contains("ulid") => {
            "ulid"
        }
        Some(serde_yaml::Value::String(value))
            if value.to_ascii_lowercase().contains("increments") =>
        {
            "increments"
        }
        _ => "default",
    }
}

fn model_timestamps_enabled(definition: &serde_yaml::Value) -> bool {
    let Some(mapping) = definition.as_mapping() else {
        return true;
    };
    !matches!(
        mapping_get(mapping, "timestamps"),
        Some(serde_yaml::Value::Bool(false))
    )
}

fn model_soft_deletes_enabled(definition: &serde_yaml::Value) -> bool {
    let Some(mapping) = definition.as_mapping() else {
        return false;
    };
    mapping_get(mapping, "softDeletes").is_some() || mapping_get(mapping, "softDeletesTz").is_some()
}

fn definition_meta_text(definition: &serde_yaml::Value, key: &str) -> String {
    definition
        .as_mapping()
        .and_then(|definition| mapping_get(definition, "meta"))
        .and_then(serde_yaml::Value::as_mapping)
        .and_then(|meta| mapping_get(meta, key))
        .map(yaml_value_to_edit_text)
        .unwrap_or_default()
}

fn definition_meta_bool(definition: &serde_yaml::Value, key: &str) -> bool {
    definition
        .as_mapping()
        .and_then(|definition| mapping_get(definition, "meta"))
        .and_then(serde_yaml::Value::as_mapping)
        .and_then(|meta| mapping_get(meta, key))
        .is_some_and(|value| {
            matches!(value, serde_yaml::Value::Bool(true))
                || value
                    .as_str()
                    .is_some_and(|value| value.eq_ignore_ascii_case("true"))
        })
}

fn change_controller_kind(definition: &mut serde_yaml::Mapping, kind: &str) -> Result<(), String> {
    match kind {
        "web" | "api" => {
            if let Some(invoke_body) = mapping_get(definition, "invokable").cloned()
                && invoke_body != serde_yaml::Value::Bool(true)
            {
                if mapping_key(definition, "__invoke").is_some() {
                    return Err("No se puede cambiar el tipo: ya existe un método __invoke.".into());
                }
                mapping_set(definition, "__invoke", invoke_body);
            }
            mapping_remove(definition, "invokable");
            mapping_set(
                definition,
                "resource",
                serde_yaml::Value::String(kind.into()),
            );
        }
        "invokable" => {
            mapping_remove(definition, "resource");
            if mapping_get(definition, "invokable").is_none() {
                if let Some(invoke_key) = mapping_key(definition, "__invoke") {
                    let invoke_body = definition.remove(&invoke_key).unwrap_or_default();
                    mapping_set(definition, "invokable", invoke_body);
                } else {
                    mapping_set(definition, "invokable", serde_yaml::Value::Bool(true));
                }
            }
        }
        "custom" => {
            if let Some(invoke_body) = mapping_get(definition, "invokable").cloned() {
                if invoke_body != serde_yaml::Value::Bool(true) {
                    if mapping_key(definition, "__invoke").is_some() {
                        return Err(
                            "No se puede cambiar el tipo: ya existe un método __invoke.".into()
                        );
                    }
                    mapping_set(definition, "__invoke", invoke_body);
                }
                mapping_remove(definition, "invokable");
            }
            mapping_remove(definition, "resource");
            if definition
                .keys()
                .filter_map(serde_yaml::Value::as_str)
                .all(|key| key.eq_ignore_ascii_case("meta"))
            {
                mapping_set(
                    definition,
                    "index",
                    serde_yaml::Value::Mapping(serde_yaml::Mapping::new()),
                );
            }
        }
        _ => return Err(format!("Tipo de controlador desconocido: {kind}.")),
    }
    Ok(())
}

fn controller_kind(definition: &serde_yaml::Value) -> &'static str {
    let Some(mapping) = definition.as_mapping() else {
        return "custom";
    };
    if let Some(resource) = mapping_get(mapping, "resource") {
        let value = yaml_value_to_edit_text(resource).to_ascii_lowercase();
        return if value == "api"
            || value
                .split(',')
                .any(|action| action.trim().starts_with("api."))
        {
            "api"
        } else {
            "web"
        };
    }
    if mapping_get(mapping, "invokable").is_some() {
        "invokable"
    } else {
        "custom"
    }
}

fn resource_actions(definition: &serde_yaml::Value, kind: &str) -> HashSet<String> {
    let available = if kind == "api" {
        API_ACTIONS
    } else {
        WEB_ACTIONS
    };
    let Some(resource) = definition
        .as_mapping()
        .and_then(|mapping| mapping_get(mapping, "resource"))
    else {
        return HashSet::new();
    };
    let text = yaml_value_to_edit_text(resource);
    if text.eq_ignore_ascii_case(kind) || text.eq_ignore_ascii_case("true") {
        return available
            .iter()
            .map(|action| (*action).to_string())
            .collect();
    }
    text.split(',')
        .map(str::trim)
        .filter(|action| {
            available
                .iter()
                .any(|available| available.eq_ignore_ascii_case(action))
        })
        .map(str::to_string)
        .collect()
}

fn set_resource_action(
    definition: &mut serde_yaml::Mapping,
    kind: &str,
    action: &str,
    enabled: bool,
) -> Result<(), String> {
    let available = if kind == "api" {
        API_ACTIONS
    } else {
        WEB_ACTIONS
    };
    let raw = mapping_get(definition, "resource")
        .map(yaml_value_to_edit_text)
        .unwrap_or_default();
    let was_all = raw.eq_ignore_ascii_case(kind) || raw.eq_ignore_ascii_case("true");
    let mut selected = if was_all {
        available
            .iter()
            .map(|action| (*action).to_string())
            .collect::<HashSet<_>>()
    } else {
        raw.split(',')
            .map(str::trim)
            .filter_map(|action| {
                available
                    .iter()
                    .find(|candidate| candidate.eq_ignore_ascii_case(action))
                    .map(|candidate| (*candidate).to_string())
            })
            .collect::<HashSet<_>>()
    };
    let unknown = if was_all {
        Vec::new()
    } else {
        raw.split(',')
            .map(str::trim)
            .filter(|action| {
                !action.is_empty()
                    && !available
                        .iter()
                        .any(|candidate| candidate.eq_ignore_ascii_case(action))
            })
            .map(str::to_string)
            .collect::<Vec<_>>()
    };
    if enabled {
        selected.insert(action.into());
    } else {
        selected.remove(action);
    }
    if selected.is_empty() && unknown.is_empty() {
        return Err("Debe quedar al menos una acción de recurso activa.".into());
    }
    let mut tokens = available
        .iter()
        .filter(|action| selected.contains(**action))
        .map(|action| (*action).to_string())
        .collect::<Vec<_>>();
    tokens.extend(unknown);
    let value = if tokens.len() == available.len()
        && tokens
            .iter()
            .all(|token| available.contains(&token.as_str()))
    {
        kind.to_string()
    } else {
        tokens.join(", ")
    };
    mapping_set(definition, "resource", serde_yaml::Value::String(value));
    Ok(())
}

fn controller_action_key(action: &str) -> &str {
    action.strip_prefix("api.").unwrap_or(action)
}

fn set_controller_statement_value(
    definition: &mut serde_yaml::Mapping,
    section_key: &str,
    statement_key: &str,
    value: String,
) -> Result<(), String> {
    let Some(section_key_value) = mapping_key(definition, section_key) else {
        return Err("La sección de sentencias ya no existe.".into());
    };
    let Some(section) = definition
        .get_mut(&section_key_value)
        .and_then(serde_yaml::Value::as_mapping_mut)
    else {
        return Err("La sección no contiene sentencias editables.".into());
    };
    if mapping_key(section, statement_key).is_none() {
        return Err("La sentencia ya no existe.".into());
    }
    mapping_set(section, statement_key, serde_yaml::Value::String(value));
    Ok(())
}

fn rename_controller_method(
    definition: &mut serde_yaml::Mapping,
    previous: &str,
    next: &str,
) -> Result<(), String> {
    if !valid_method_name(next) {
        return Err("El nombre del método debe ser un identificador válido.".into());
    }
    let Some(previous_key) = mapping_key(definition, previous) else {
        return Err("El método ya no existe.".into());
    };
    if let Some(next_key) = mapping_key(definition, next)
        && next_key != previous_key
    {
        return Err(format!("Ya existe un método llamado «{next}»."));
    }
    let Some(value) = definition.remove(&previous_key) else {
        return Err("El método ya no existe.".into());
    };
    mapping_set(definition, next, value);
    Ok(())
}

fn valid_method_name(name: &str) -> bool {
    let mut characters = name.chars();
    characters
        .next()
        .is_some_and(|first| first == '_' || first.is_ascii_alphabetic())
        && characters.all(|character| character == '_' || character.is_ascii_alphanumeric())
}

fn statement_base_key(key: &str) -> &str {
    key.split_once('-').map_or(key, |(base, _)| base)
}

fn is_repeatable_statement(statement: &str) -> bool {
    matches!(statement, "dispatch" | "fire" | "send" | "notify")
}

fn parse_column_definition(definition: &serde_yaml::Value) -> ColumnDefinitionParts {
    let raw = definition
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| serde_yaml::to_string(definition).unwrap_or_default());
    let mut parts = ColumnDefinitionParts::default();
    let mut tokens = tokenize_column_definition(raw.trim());
    if let Some(first) = (!tokens.is_empty()).then(|| tokens.remove(0)) {
        if let Some((kind, attributes)) = first.split_once(':') {
            parts.kind = kind.trim().into();
            parts.attributes = attributes.trim().into();
        } else {
            parts.kind = first.trim().into();
        }
    }
    for token in tokens {
        match token.as_str() {
            "nullable" => parts.nullable = true,
            "unique" => parts.unique = true,
            "index" => parts.index = true,
            "unsigned" => parts.unsigned = true,
            "primary" => parts.primary = true,
            "useCurrent" => parts.use_current = true,
            _ if token.starts_with("default:") => {
                parts.default = Some(token["default:".len()..].into())
            }
            _ if token.starts_with("comment:") => {
                parts.comment = Some(token["comment:".len()..].into())
            }
            _ => parts.extras.push(token),
        }
    }
    if parts.kind.is_empty() {
        parts.kind = "string".into();
    }
    parts
}

fn unquote_column_value(value: &str) -> String {
    serde_yaml::from_str::<String>(value).unwrap_or_else(|_| value.to_string())
}

fn tokenize_column_definition(value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut token = String::new();
    let mut quote = None;
    let mut escaped = false;
    for character in value.chars() {
        if escaped {
            token.push(character);
            escaped = false;
        } else if character == '\\' && quote.is_some() {
            token.push(character);
            escaped = true;
        } else if Some(character) == quote {
            token.push(character);
            quote = None;
        } else if quote.is_none() && (character == '"' || character == '\'') {
            token.push(character);
            quote = Some(character);
        } else if character.is_whitespace() && quote.is_none() {
            if !token.is_empty() {
                tokens.push(std::mem::take(&mut token));
            }
        } else {
            token.push(character);
        }
    }
    if !token.is_empty() {
        tokens.push(token);
    }
    tokens
}

fn encode_column_value(value: &str) -> String {
    if value.starts_with('"') && value.ends_with('"')
        || value.starts_with('\'') && value.ends_with('\'')
        || !value.chars().any(char::is_whitespace)
    {
        value.into()
    } else {
        serde_json::to_string(value).unwrap_or_else(|_| format!("{value:?}"))
    }
}

fn compose_column_definition(parts: ColumnDefinitionParts) -> String {
    let mut tokens = vec![if parts.attributes.is_empty() {
        parts.kind
    } else {
        format!("{}:{}", parts.kind, parts.attributes)
    }];
    for (enabled, name) in [
        (parts.use_current, "useCurrent"),
        (parts.default.is_some(), "default"),
        (parts.nullable, "nullable"),
        (parts.unsigned, "unsigned"),
        (parts.unique, "unique"),
        (parts.index, "index"),
        (parts.primary, "primary"),
        (parts.comment.is_some(), "comment"),
    ] {
        if !enabled {
            continue;
        }
        let value = match name {
            "default" => parts.default.as_deref(),
            "comment" => parts.comment.as_deref(),
            _ => None,
        };
        tokens.push(value.map_or_else(|| name.into(), |value| format!("{name}:{value}")));
    }
    tokens.extend(parts.extras);
    tokens.join(" ")
}

fn canvas_edge_points(source: &Node, target: &Node) -> (f32, f32, f32, f32) {
    let source_left = source.position.x as f32;
    let source_middle_y = source.position.y as f32 + canvas_node_height(source) / 2.0;
    let target_left = target.position.x as f32;
    let target_middle_y = target.position.y as f32 + canvas_node_height(target) / 2.0;
    if target_left >= source_left {
        (
            source_left + CANVAS_NODE_WIDTH,
            source_middle_y,
            target_left,
            target_middle_y,
        )
    } else {
        (
            source_left,
            source_middle_y,
            target_left + CANVAS_NODE_WIDTH,
            target_middle_y,
        )
    }
}

fn paint_canvas_edge(
    builder: &mut PathBuilder,
    origin: gpui::Point<Pixels>,
    offset: (f32, f32),
    zoom: f32,
    start_x: f32,
    start_y: f32,
    end_x: f32,
    end_y: f32,
) {
    let start_x = offset.0 + start_x * zoom;
    let start_y = offset.1 + start_y * zoom;
    let end_x = offset.0 + end_x * zoom;
    let end_y = offset.1 + end_y * zoom;
    let direction = if end_x >= start_x { 1.0 } else { -1.0 };
    let control_offset = ((end_x - start_x).abs() * 0.45).max(32.0 * zoom);
    builder.move_to(point(origin.x + px(start_x), origin.y + px(start_y)));
    for step in 1..=20 {
        let t = step as f32 / 20.0;
        let inverse = 1.0 - t;
        let x = inverse.powi(3) * start_x
            + 3.0 * inverse.powi(2) * t * (start_x + control_offset * direction)
            + 3.0 * inverse * t.powi(2) * (end_x - control_offset * direction)
            + t.powi(3) * end_x;
        let y = inverse.powi(3) * start_y
            + 3.0 * inverse.powi(2) * t * start_y
            + 3.0 * inverse * t.powi(2) * end_y
            + t.powi(3) * end_y;
        builder.line_to(point(origin.x + px(x), origin.y + px(y)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_canvas_height_expands_for_every_column() {
        let mut workspace = Workspace::empty();
        let node_id = workspace.add_model();
        let node = workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
            .unwrap();
        let empty_height = canvas_node_height(node);
        for index in 0..5 {
            node.data.columns.push(Column {
                id: format!("column-{index}"),
                name: format!("field_{index}"),
                definition: serde_yaml::Value::String("string".into()),
            });
        }

        assert_eq!(canvas_node_height(node), empty_height + 4.0 * 17.0);
    }

    #[test]
    fn minimap_projects_nodes_and_maps_clicks_back_to_graph() {
        let mut workspace = Workspace::empty();
        let first = workspace.add_model();
        let second = workspace.add_model();
        workspace.nodes[0].position.x = -240.0;
        workspace.nodes[0].position.y = 90.0;
        workspace.nodes[1].position.x = 520.0;
        workspace.nodes[1].position.y = 330.0;
        let layout = MinimapLayout::new(&workspace.nodes).unwrap();

        let (node_x, node_y) = layout.project(
            workspace.nodes[0].position.x as f32,
            workspace.nodes[0].position.y as f32,
        );
        let (view_x, view_y, view_width, view_height) =
            layout.viewport_rect((20.0, 30.0), 0.75, (1000.0, 700.0));

        assert!(node_x >= layout.content_left && node_x <= MINIMAP_MAP_WIDTH);
        assert!(node_y >= layout.content_top && node_y <= MINIMAP_MAP_HEIGHT);
        assert!((0.0..=MINIMAP_MAP_WIDTH).contains(&view_x));
        assert!((0.0..=MINIMAP_MAP_HEIGHT).contains(&view_y));
        assert!(view_width > 0.0 && view_height > 0.0);
        for node in &workspace.nodes {
            let (map_x, map_y) = layout.project(node.position.x as f32, node.position.y as f32);
            let (graph_x, graph_y) = layout.graph_position(map_x, map_y);
            assert!((graph_x - node.position.x as f32).abs() < 0.01);
            assert!((graph_y - node.position.y as f32).abs() < 0.01);
        }
        assert!(workspace.nodes.iter().any(|node| node.id == first));
        assert!(workspace.nodes.iter().any(|node| node.id == second));
    }

    #[test]
    fn canvas_selection_supports_modifier_toggle_and_additive_mode() {
        let mut selected = HashSet::from(["node-a".to_string()]);

        update_canvas_selection(&mut selected, "node-b", false, true);
        assert_eq!(selected, HashSet::from(["node-a".into(), "node-b".into()]));
        update_canvas_selection(&mut selected, "node-a", false, true);
        assert_eq!(selected, HashSet::from(["node-b".into()]));

        update_canvas_selection(&mut selected, "node-c", false, false);
        assert_eq!(selected, HashSet::from(["node-c".into()]));
        update_canvas_selection(&mut selected, "node-d", true, false);
        assert_eq!(selected, HashSet::from(["node-c".into(), "node-d".into()]));
    }

    #[test]
    fn workspace_history_undoes_redoes_and_discards_redo_after_new_change() {
        let mut workspace = Workspace::empty();
        let mut history = WorkspaceHistory::new(workspace.clone());

        workspace.project_name = "First".into();
        history.record(&workspace);
        workspace.project_name = "Second".into();
        history.record(&workspace);

        assert!(history.undo(&mut workspace));
        assert_eq!(workspace.project_name, "First");
        assert!(history.redo(&mut workspace));
        assert_eq!(workspace.project_name, "Second");

        assert!(history.undo(&mut workspace));
        workspace.project_name = "Branch".into();
        history.record(&workspace);
        assert!(!history.can_redo());
        assert!(!history.redo(&mut workspace));
        assert_eq!(workspace.project_name, "Branch");
    }

    #[test]
    fn column_edits_preserve_modifiers_and_unknown_clauses() {
        let raw = serde_yaml::Value::String(
            r#"string:255 nullable unique foreign:users.id default:0 comment:"public name""#.into(),
        );
        let mut parts = parse_column_definition(&raw);
        parts.index = true;
        let reparsed =
            parse_column_definition(&serde_yaml::Value::String(compose_column_definition(parts)));

        assert_eq!(reparsed.kind, "string");
        assert_eq!(reparsed.attributes, "255");
        assert!(reparsed.nullable);
        assert!(reparsed.unique);
        assert!(reparsed.index);
        assert_eq!(reparsed.default.as_deref(), Some("0"));
        assert_eq!(reparsed.comment.as_deref(), Some(r#""public name""#));
        assert_eq!(reparsed.extras, ["foreign:users.id"]);
    }

    #[test]
    fn text_values_with_spaces_remain_a_single_clause() {
        let value = encode_column_value("hello world");
        let parts = ColumnDefinitionParts {
            kind: "string".into(),
            default: Some(value),
            ..Default::default()
        };
        let reparsed =
            parse_column_definition(&serde_yaml::Value::String(compose_column_definition(parts)));

        assert_eq!(
            reparsed.default.as_deref().map(unquote_column_value),
            Some("hello world".into())
        );
    }

    #[test]
    fn model_meta_edits_preserve_indexes_and_other_metadata() {
        let mut definition: serde_yaml::Value = serde_yaml::from_str(
            "id: uuid primary\nindexes:\n  - columns: [email]\nmeta:\n  connection: mysql\n",
        )
        .unwrap();
        let mapping = definition.as_mapping_mut().unwrap();
        set_model_primary_key_definition(mapping, "ulid");
        set_model_definition_toggle(mapping, ModelSetting::Timestamps, false);
        set_model_definition_toggle(mapping, ModelSetting::SoftDeletes, true);
        set_mapping_path(
            mapping,
            &["meta".into(), "table".into()],
            Some(serde_yaml::Value::String("legacy_users".into())),
        );

        let mapping = definition.as_mapping().unwrap();
        let meta = mapping_get(mapping, "meta")
            .and_then(serde_yaml::Value::as_mapping)
            .unwrap();
        assert_eq!(
            mapping_get(meta, "table").and_then(serde_yaml::Value::as_str),
            Some("legacy_users")
        );
        assert_eq!(
            mapping_get(meta, "connection").and_then(serde_yaml::Value::as_str),
            Some("mysql")
        );
        assert!(mapping_get(mapping, "indexes").is_some());
        assert_eq!(
            mapping_get(mapping, "id").and_then(serde_yaml::Value::as_str),
            Some("ulid primary")
        );
        assert!(matches!(
            mapping_get(mapping, "timestamps"),
            Some(serde_yaml::Value::Bool(false))
        ));
        assert!(matches!(
            mapping_get(mapping, "softDeletes"),
            Some(serde_yaml::Value::Bool(true))
        ));
        assert_eq!(model_primary_key(&definition), "ulid");
        let serialized = serde_yaml::to_string(&definition).unwrap();
        assert!(serialized.contains("indexes:"));
        assert!(serialized.contains("legacy_users"));
    }

    #[test]
    fn controller_kind_switches_preserve_invokable_statements() {
        let mut definition: serde_yaml::Value =
            serde_yaml::from_str("invokable:\n  query: User\n  render: users.show\n").unwrap();
        change_controller_kind(definition.as_mapping_mut().unwrap(), "custom").unwrap();
        assert_eq!(controller_kind(&definition), "custom");
        assert!(mapping_get(definition.as_mapping().unwrap(), "__invoke").is_some());

        change_controller_kind(definition.as_mapping_mut().unwrap(), "invokable").unwrap();
        assert_eq!(controller_kind(&definition), "invokable");
        assert_eq!(
            mapping_get(definition.as_mapping().unwrap(), "invokable")
                .and_then(serde_yaml::Value::as_mapping)
                .and_then(|body| mapping_get(body, "render"))
                .and_then(serde_yaml::Value::as_str),
            Some("users.show")
        );
    }

    #[test]
    fn disabling_resource_action_keeps_method_body_and_unknown_actions() {
        let mut definition: serde_yaml::Value =
            serde_yaml::from_str("resource: INDEX, future.action\nindex:\n  query: User\n")
                .unwrap();
        let mapping = definition.as_mapping_mut().unwrap();

        set_resource_action(mapping, "web", "index", false).unwrap();

        assert_eq!(
            mapping_get(mapping, "resource").and_then(serde_yaml::Value::as_str),
            Some("future.action")
        );
        assert_eq!(
            mapping_get(mapping, "index")
                .and_then(serde_yaml::Value::as_mapping)
                .and_then(|body| mapping_get(body, "query"))
                .and_then(serde_yaml::Value::as_str),
            Some("User")
        );
    }
}

fn action_button(label: &str) -> Stateful<Div> {
    action_button_with_id(label.to_string(), label)
}

fn action_button_with_id(id: impl Into<SharedString>, label: &str) -> Stateful<Div> {
    div()
        .px_2()
        .py_1()
        .rounded_md()
        .bg(rgb(0x344353))
        .hover(|style| style.bg(rgb(0x465b70)))
        .cursor_pointer()
        .text_sm()
        .child(label.to_string())
        .id(ElementId::Name(id.into()))
}

fn history_action_button_with_id(
    id: impl Into<SharedString>,
    label: &str,
    enabled: bool,
) -> Stateful<Div> {
    let button = div()
        .px_2()
        .py_1()
        .rounded_md()
        .bg(if enabled {
            rgb(0x344353)
        } else {
            rgb(0x252c34)
        })
        .text_color(if enabled {
            rgb(0xe6edf3)
        } else {
            rgb(0x778592)
        })
        .text_sm()
        .child(label.to_string())
        .id(ElementId::Name(id.into()));
    if enabled {
        button
            .hover(|style| style.bg(rgb(0x465b70)))
            .cursor_pointer()
    } else {
        button
    }
}

fn element_id(id: impl Into<SharedString>) -> ElementId {
    ElementId::Name(id.into())
}

fn starter_workspace() -> Workspace {
    let mut workspace = Workspace::empty();
    let user_id = workspace.add_model();
    let post_id = workspace.add_model();
    if let Some(user) = workspace.nodes.iter_mut().find(|node| node.id == user_id) {
        user.data.name = "User".into();
        user.data.columns.push(Column {
            id: "col-user-name".into(),
            name: "name".into(),
            definition: serde_yaml::Value::String("string:255".into()),
        });
    }
    if let Some(post) = workspace.nodes.iter_mut().find(|node| node.id == post_id) {
        post.data.name = "Post".into();
        post.data.columns.push(Column {
            id: "col-post-title".into(),
            name: "title".into(),
            definition: serde_yaml::Value::String("string:255".into()),
        });
        post.data.relationships.push(Relationship {
            id: "rel-post-user".into(),
            kind: "belongsTo".into(),
            target: "User".into(),
        });
    }
    let controller_id = workspace.add_controller();
    if let Some(controller) = workspace
        .nodes
        .iter_mut()
        .find(|node| node.id == controller_id)
    {
        controller.data.name = "Post".into();
        controller.data.model_id = Some(post_id);
    }
    workspace.project_name = "Blog".into();
    workspace
}

fn workspace_path() -> Result<PathBuf, String> {
    if let Some(config) = std::env::var_os("XDG_CONFIG_HOME") {
        return Ok(PathBuf::from(config).join("blueprint-studio/gpui-workspace.json"));
    }
    #[cfg(target_os = "windows")]
    if let Some(app_data) = std::env::var_os("APPDATA") {
        return Ok(PathBuf::from(app_data).join("Blueprint Studio/gpui-workspace.json"));
    }
    let home = std::env::var_os("HOME")
        .ok_or_else(|| "No se encontró el directorio de configuración del usuario.".to_string())?;
    Ok(PathBuf::from(home).join(".config/blueprint-studio/gpui-workspace.json"))
}

fn load_workspace() -> Result<Option<Workspace>, String> {
    let path = workspace_path()?;
    if !path.exists() {
        return Ok(None);
    }
    let contents = fs::read_to_string(&path)
        .map_err(|error| format!("No se pudo leer {}: {error}", path.display()))?;
    let workspace = serde_json::from_str(&contents)
        .map_err(|error| format!("El espacio local {} no es válido: {error}", path.display()))?;
    Ok(Some(workspace))
}

fn save_workspace(workspace: &Workspace) -> Result<(), String> {
    let path = workspace_path()?;
    let directory = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(directory)
        .map_err(|error| format!("No se pudo crear {}: {error}", directory.display()))?;
    let contents = serde_json::to_vec_pretty(workspace)
        .map_err(|error| format!("No se pudo serializar el espacio local: {error}"))?;
    fs::write(&path, contents)
        .map_err(|error| format!("No se pudo guardar {}: {error}", path.display()))
}

fn main() {
    Application::new().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(1440.0), px(960.0)), cx);
        let window = cx
            .open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    titlebar: Some(TitlebarOptions {
                        title: Some("Blueprint Studio".into()),
                        ..Default::default()
                    }),
                    app_id: Some("blueprint-studio".into()),
                    focus: true,
                    show: true,
                    ..Default::default()
                },
                |_, cx| cx.new(Studio::new),
            )
            .unwrap_or_else(|error| panic!("No se pudo abrir la ventana principal: {error}"));
        window
            .update(cx, |_, window, _| window.activate_window())
            .unwrap_or_else(|error| panic!("No se pudo activar la ventana principal: {error}"));
        cx.activate(true);
    });
}
