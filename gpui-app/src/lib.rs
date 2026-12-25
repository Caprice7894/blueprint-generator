use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const LAYOUT_MARKER: &str = "# @blueprint-studio-layout";
const LAYOUT_END: &str = "# @blueprint-studio-layout-end";
const LAYOUT_VERSION: u8 = 2;
pub const RELATIONSHIP_TYPES: &[&str] = &[
    "belongsTo",
    "hasOne",
    "hasMany",
    "belongsToMany",
    "morphTo",
    "morphMany",
    "morphOne",
    "morphToMany",
    "morphedByMany",
    "hasOneThrough",
    "hasManyThrough",
];
const MODEL_SPECIAL_KEYS: &[&str] = &[
    "id",
    "timestamps",
    "timestampstz",
    "softdeletes",
    "softdeletestz",
    "relationships",
    "indexes",
    "meta",
];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Column {
    pub id: String,
    pub name: String,
    pub definition: Value,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Relationship {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub target: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeData {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_class: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    #[serde(default)]
    pub seeder: bool,
    #[serde(default)]
    pub columns: Vec<Column>,
    #[serde(default)]
    pub relationships: Vec<Relationship>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(default)]
    pub definition: Value,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Node {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub position: Point,
    pub data: NodeData,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Workspace {
    pub project_name: String,
    pub nodes: Vec<Node>,
    #[serde(default)]
    pub extra_sections: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub class_path: String,
    pub node_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edge {
    pub source_id: String,
    pub target_id: String,
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct LayoutPayload {
    v: u8,
    positions: BTreeMap<String, [f64; 2]>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    groups: BTreeMap<String, LayoutGroup>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(untagged)]
enum LayoutGroup {
    Legacy(String),
    #[serde(rename_all = "camelCase")]
    Details {
        name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        class_path: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        id: String,
    },
}

impl Workspace {
    pub fn empty() -> Self {
        Self {
            project_name: "My Laravel App".into(),
            nodes: Vec::new(),
            extra_sections: BTreeMap::new(),
        }
    }

    pub fn add_model(&mut self) -> String {
        let index = self
            .nodes
            .iter()
            .filter(|node| node.kind == "model")
            .count()
            + 1;
        let name = unique_node_name(&self.nodes, &format!("Model{index}"), "model");
        let id = format!("model-{}", uuid::Uuid::new_v4());
        let mut definition = Mapping::new();
        definition.insert(string("timestamps"), Value::Bool(true));
        self.nodes.push(Node {
            id: id.clone(),
            kind: "model".into(),
            position: Point {
                x: 50.0 + (index as f64 % 3.0) * 300.0,
                y: 50.0 + ((index - 1) / 3) as f64 * 260.0,
            },
            data: NodeData {
                name,
                group: None,
                group_class: None,
                group_id: None,
                seeder: false,
                columns: Vec::new(),
                relationships: Vec::new(),
                model_id: None,
                definition: Value::Mapping(definition),
            },
        });
        id
    }

    pub fn add_controller(&mut self) -> String {
        let index = self
            .nodes
            .iter()
            .filter(|node| node.kind == "controller")
            .count()
            + 1;
        let name = unique_node_name(&self.nodes, &format!("Controller{index}"), "controller");
        let id = format!("controller-{}", uuid::Uuid::new_v4());
        let mut definition = Mapping::new();
        definition.insert(string("resource"), string("web"));
        let model_id = self
            .nodes
            .iter()
            .find(|node| node.kind == "model")
            .map(|node| node.id.clone());
        self.nodes.push(Node {
            id: id.clone(),
            kind: "controller".into(),
            position: Point {
                x: 1000.0,
                y: 50.0 + index as f64 * 190.0,
            },
            data: NodeData {
                name,
                group: None,
                group_class: None,
                group_id: None,
                seeder: false,
                columns: Vec::new(),
                relationships: Vec::new(),
                model_id,
                definition: Value::Mapping(definition),
            },
        });
        id
    }

    pub fn add_relationship(&mut self, source_id: &str) -> Result<(), String> {
        let target = self
            .nodes
            .iter()
            .find(|node| node.kind == "model" && node.id != source_id)
            .map(|node| node.data.name.clone())
            .ok_or_else(|| "Agrega otro modelo antes de crear una relación.".to_string())?;
        let source = self
            .nodes
            .iter_mut()
            .find(|node| node.id == source_id && node.kind == "model")
            .ok_or_else(|| "Selecciona un nodo de modelo para crear la relación.".to_string())?;
        source.data.relationships.push(Relationship {
            id: format!("rel-{}", uuid::Uuid::new_v4()),
            kind: "belongsTo".into(),
            target,
        });
        Ok(())
    }

    pub fn connect_nodes(&mut self, source_id: &str, target_id: &str) -> Result<(), String> {
        if source_id == target_id {
            return Err("Un nodo no puede conectarse consigo mismo.".into());
        }
        let source_index = self
            .nodes
            .iter()
            .position(|node| node.id == source_id)
            .ok_or_else(|| "El nodo de origen ya no existe.".to_string())?;
        let Some(target) = self.nodes.iter().find(|node| node.id == target_id) else {
            return Err("El nodo de destino ya no existe.".into());
        };
        let source_kind = self.nodes[source_index].kind.clone();
        let target_kind = target.kind.clone();
        let target_name = model_yaml_name(target);
        let target_node_id = target.id.clone();
        match (source_kind.as_str(), target_kind.as_str()) {
            ("model", "model") => {
                let models = self
                    .nodes
                    .iter()
                    .filter(|node| node.kind == "model")
                    .collect::<Vec<_>>();
                let already_connected =
                    self.nodes[source_index]
                        .data
                        .relationships
                        .iter()
                        .any(|relationship| {
                            find_model_target(&models, &relationship.target)
                                .is_some_and(|model| model.id == target_node_id)
                        });
                if already_connected {
                    return Err("Ya existe una relación con ese modelo.".into());
                }
                self.nodes[source_index]
                    .data
                    .relationships
                    .push(Relationship {
                        id: format!("rel-{}", uuid::Uuid::new_v4()),
                        kind: "belongsTo".into(),
                        target: target_name,
                    });
            }
            ("controller", "model") => {
                self.nodes[source_index].data.model_id = Some(target_node_id);
            }
            ("model", "controller") => {
                let Some(source_node_id) = self.nodes.get(source_index).map(|node| node.id.clone())
                else {
                    return Err("El nodo de origen ya no existe.".into());
                };
                let Some(controller) = self.nodes.iter_mut().find(|node| node.id == target_node_id)
                else {
                    return Err("El nodo de destino ya no existe.".into());
                };
                controller.data.model_id = Some(source_node_id);
            }
            ("controller", "controller") => {
                return Err("No se pueden conectar dos controladores.".into());
            }
            _ => return Err("Este tipo de nodo no admite conexiones.".into()),
        }
        Ok(())
    }

    pub fn groups(&self) -> Vec<Group> {
        let mut grouped: Vec<Group> = Vec::new();
        let mut indices = HashMap::<String, usize>::new();
        for node in &self.nodes {
            let Some(name) = node
                .data
                .group
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
            else {
                continue;
            };
            let id = node
                .data
                .group_id
                .clone()
                .unwrap_or_else(|| format!("legacy:{name}"));
            let index = *indices.entry(id.clone()).or_insert_with(|| {
                grouped.push(Group {
                    id,
                    name: name.to_string(),
                    class_path: node.data.group_class.clone().unwrap_or_default(),
                    node_ids: Vec::new(),
                });
                grouped.len() - 1
            });
            let group = &mut grouped[index];
            if group.class_path.is_empty() {
                group.class_path = node.data.group_class.clone().unwrap_or_default();
            }
            group.node_ids.push(node.id.clone());
        }
        grouped
    }

    pub fn assign_group(
        &mut self,
        node_ids: &HashSet<String>,
        name: &str,
    ) -> Result<String, String> {
        let name = normalize_group_name(name);
        if name.is_empty() {
            return Err("El nombre del grupo no puede estar vacío.".into());
        }
        let existing = self.groups().into_iter().find(|group| group.name == name);
        let id = existing
            .as_ref()
            .map(|group| group.id.clone())
            .unwrap_or_else(|| format!("grp-{}", uuid::Uuid::new_v4()));
        let class_path = existing
            .map(|group| group.class_path)
            .filter(|path| !path.is_empty())
            .unwrap_or_else(|| fallback_class_path(&name));
        for node in &mut self.nodes {
            if node_ids.contains(&node.id) || node.data.group.as_deref() == Some(&name) {
                node.data.group = Some(name.clone());
                node.data.group_class = Some(class_path.clone());
                node.data.group_id = Some(id.clone());
            }
        }
        Ok(id)
    }

    pub fn rename_group(&mut self, group_id: &str, new_name: &str) -> Result<(), String> {
        let new_name = normalize_group_name(new_name);
        if new_name.is_empty() {
            return Err("El nombre del grupo no puede estar vacío.".into());
        }
        if self
            .groups()
            .iter()
            .any(|group| group.id != group_id && group.name.eq_ignore_ascii_case(&new_name))
        {
            return Err(format!("Ya existe un grupo llamado «{new_name}»."));
        }
        let group = self
            .groups()
            .into_iter()
            .find(|group| group.id == group_id)
            .ok_or_else(|| "El grupo ya no existe.".to_string())?;
        for node in &mut self.nodes {
            if node.data.group_id.as_deref() == Some(group_id)
                || (node.data.group_id.is_none() && node.data.group.as_deref() == Some(&group.name))
            {
                node.data.group = Some(new_name.clone());
                node.data.group_id = Some(group_id.to_string());
            }
        }
        Ok(())
    }

    pub fn ungroup(&mut self, group_id: &str) {
        let group_name = self
            .groups()
            .into_iter()
            .find(|group| group.id == group_id)
            .map(|group| group.name);
        for node in &mut self.nodes {
            if node.data.group_id.as_deref() == Some(group_id)
                || (node.data.group_id.is_none()
                    && group_name.as_deref() == node.data.group.as_deref())
            {
                node.data.group = None;
                node.data.group_class = None;
                node.data.group_id = None;
            }
        }
    }

    pub fn remove_node(&mut self, id: &str) {
        self.nodes.retain(|node| node.id != id);
        for node in &mut self.nodes {
            if node.data.model_id.as_deref() == Some(id) {
                node.data.model_id = None;
            }
        }
    }

    pub fn edges(&self) -> Vec<Edge> {
        let models: Vec<&Node> = self
            .nodes
            .iter()
            .filter(|node| node.kind == "model")
            .collect();
        let mut edges = Vec::new();
        for node in &self.nodes {
            if node.kind == "model" {
                for relation in &node.data.relationships {
                    if let Some(target) = find_model_target(&models, &relation.target) {
                        if target.id != node.id {
                            edges.push(Edge {
                                source_id: node.id.clone(),
                                target_id: target.id.clone(),
                                label: relation.kind.clone(),
                            });
                        }
                    }
                }
            } else if node.kind == "controller" {
                if let Some(target) = node
                    .data
                    .model_id
                    .as_deref()
                    .and_then(|id| self.nodes.iter().find(|item| item.id == id))
                {
                    if target.kind == "model" {
                        edges.push(Edge {
                            source_id: node.id.clone(),
                            target_id: target.id.clone(),
                            label: "handles".into(),
                        });
                    }
                }
            }
        }
        edges
    }
}

pub fn import_yaml(contents: &str) -> Result<Workspace, String> {
    if contents.trim().is_empty() {
        return Err("El archivo YAML está vacío.".into());
    }
    let document: Value =
        serde_yaml::from_str(contents).map_err(|error| format!("YAML inválido: {error}"))?;
    let root = document
        .as_mapping()
        .ok_or_else(|| "El borrador debe ser un mapa YAML.".to_string())?;
    let layout = read_layout(contents);
    let mut workspace = Workspace::empty();
    workspace.project_name =
        project_name_from_header(contents).unwrap_or_else(|| workspace.project_name.clone());

    let models = mapping_get(root, "models")
        .and_then(Value::as_mapping)
        .cloned()
        .unwrap_or_default();
    let controllers = mapping_get(root, "controllers")
        .and_then(Value::as_mapping)
        .cloned()
        .unwrap_or_default();
    if models.is_empty() && controllers.is_empty() {
        return Err("No se encontraron modelos ni controladores.".into());
    }

    let seeders = parse_seeders(mapping_get(root, "seeders"));
    let model_count = models.len();
    for (index, (raw_name, definition)) in models.into_iter().enumerate() {
        let raw_name = raw_name
            .as_str()
            .ok_or_else(|| "Los nombres de modelo deben ser cadenas.".to_string())?;
        let (group_class, name) = split_namespaced_name(raw_name);
        let map = definition.as_mapping().ok_or_else(|| {
            format!("El modelo «{raw_name}» debe tener una definición tipo mapa.")
        })?;
        let mut model_definition = map.clone();
        let relationships = take_relationships(&mut model_definition);
        let columns = take_columns(&mut model_definition);
        let is_seeder = seeders.contains(raw_name) || seeders.contains(&name);
        let key = format!("model:{raw_name}");
        let (position, group) = layout_data(layout.as_ref(), &key);
        workspace.nodes.push(Node {
            id: format!("model-{}", uuid::Uuid::new_v4()),
            kind: "model".into(),
            position: position.unwrap_or_else(|| default_model_position(index)),
            data: NodeData {
                name: name.to_string(),
                group: group
                    .as_ref()
                    .map(|value| value.0.clone())
                    .or_else(|| (!group_class.is_empty()).then(|| group_class.clone())),
                group_class: group
                    .as_ref()
                    .map(|value| value.1.clone())
                    .or_else(|| (!group_class.is_empty()).then(|| group_class.clone())),
                group_id: group
                    .as_ref()
                    .and_then(|value| (!value.2.is_empty()).then(|| value.2.clone()))
                    .or_else(|| (!group_class.is_empty()).then(|| format!("import:{group_class}"))),
                seeder: is_seeder,
                columns,
                relationships,
                model_id: None,
                definition: Value::Mapping(model_definition),
            },
        });
    }

    let models = workspace
        .nodes
        .iter()
        .filter(|node| node.kind == "model")
        .map(|node| (node.data.name.to_lowercase(), node.id.clone()))
        .collect::<HashMap<_, _>>();
    for (index, (raw_name, definition)) in controllers.into_iter().enumerate() {
        let name = raw_name
            .as_str()
            .ok_or_else(|| "Los nombres de controlador deben ser cadenas.".to_string())?;
        let key = format!("controller:{name}");
        let (position, group) = layout_data(layout.as_ref(), &key);
        let model_name = controller_model_name(name);
        let model_id = models.get(&model_name.to_lowercase()).cloned();
        workspace.nodes.push(Node {
            id: format!("controller-{}", uuid::Uuid::new_v4()),
            kind: "controller".into(),
            position: position.unwrap_or_else(|| Point {
                x: 60.0 + model_count.div_ceil(3) as f64 * 330.0,
                y: 40.0 + index as f64 * 190.0,
            }),
            data: NodeData {
                name: name.to_string(),
                group: group.as_ref().map(|value| value.0.clone()),
                group_class: group
                    .as_ref()
                    .map(|value| value.1.clone())
                    .filter(|value| !value.is_empty()),
                group_id: group
                    .as_ref()
                    .map(|value| value.2.clone())
                    .filter(|value| !value.is_empty()),
                seeder: false,
                columns: Vec::new(),
                relationships: Vec::new(),
                model_id,
                definition,
            },
        });
    }
    for (key, value) in root {
        let Some(key) = key.as_str() else {
            continue;
        };
        if !["models", "controllers", "seeders"]
            .iter()
            .any(|known| known.eq_ignore_ascii_case(key))
        {
            workspace
                .extra_sections
                .insert(key.to_string(), value.clone());
        }
    }
    Ok(workspace)
}

pub fn export_yaml(workspace: &Workspace) -> Result<String, String> {
    let mut root = Mapping::new();
    for (key, value) in &workspace.extra_sections {
        if !["models", "controllers", "seeders"]
            .iter()
            .any(|known| known.eq_ignore_ascii_case(key))
        {
            root.insert(string(key), value.clone());
        }
    }

    let mut models = Mapping::new();
    for node in workspace.nodes.iter().filter(|node| node.kind == "model") {
        let name = model_yaml_name(node);
        if name.is_empty() {
            continue;
        }
        let mut definition = node
            .data
            .definition
            .as_mapping()
            .cloned()
            .unwrap_or_default();
        for column in &node.data.columns {
            if !column.name.trim().is_empty() {
                definition.insert(string(&column.name), column.definition.clone());
            }
        }
        write_relationships(&mut definition, &node.data.relationships);
        models.insert(string(&name), Value::Mapping(definition));
    }
    if !models.is_empty() {
        root.insert(string("models"), Value::Mapping(models));
    }

    let mut controllers = Mapping::new();
    for node in workspace
        .nodes
        .iter()
        .filter(|node| node.kind == "controller")
    {
        if !node.data.name.trim().is_empty() {
            controllers.insert(string(&node.data.name), node.data.definition.clone());
        }
    }
    if !controllers.is_empty() {
        root.insert(string("controllers"), Value::Mapping(controllers));
    }

    let seeders = workspace
        .nodes
        .iter()
        .filter(|node| node.kind == "model" && node.data.seeder)
        .map(model_yaml_name)
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>();
    if !seeders.is_empty() {
        root.insert(string("seeders"), string(&seeders.join(", ")));
    }

    let mut output = format!(
        "# Laravel Blueprint draft - {}\n# Generated with Blueprint Studio. Build with: php artisan blueprint:build\n\n",
        workspace.project_name.trim()
    );
    output.push_str(
        &serde_yaml::to_string(&Value::Mapping(root))
            .map_err(|error| format!("No se pudo generar YAML: {error}"))?,
    );
    output.push('\n');
    let layout = encode_layout(workspace)?;
    if !layout.is_empty() {
        output.push_str(&layout);
        output.push('\n');
    }
    Ok(output)
}

pub fn encode_layout(workspace: &Workspace) -> Result<String, String> {
    let mut positions = BTreeMap::new();
    let mut groups = BTreeMap::new();
    for node in &workspace.nodes {
        let name = layout_name(node);
        if name.is_empty() {
            continue;
        }
        let key = format!("{}:{name}", node.kind);
        positions.insert(
            key.clone(),
            [node.position.x.round(), node.position.y.round()],
        );
        if let Some(group_name) = node
            .data
            .group
            .as_deref()
            .filter(|name| !name.trim().is_empty())
        {
            groups.insert(
                key,
                LayoutGroup::Details {
                    name: group_name.to_string(),
                    class_path: node.data.group_class.clone().unwrap_or_default(),
                    id: node.data.group_id.clone().unwrap_or_default(),
                },
            );
        }
    }
    if positions.is_empty() {
        return Ok(String::new());
    }
    let payload = serde_json::to_vec(&LayoutPayload {
        v: LAYOUT_VERSION,
        positions,
        groups,
    })
    .map_err(|error| format!("No se pudo guardar el diseño del lienzo: {error}"))?;
    let encoded = URL_SAFE_NO_PAD.encode(payload);
    let chunks = encoded
        .as_bytes()
        .chunks(92)
        .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
        .collect::<Vec<_>>();
    Ok(std::iter::once(
        "# Blueprint Studio canvas layout (safe to keep; Blueprint ignores comments).".to_string(),
    )
    .chain(std::iter::once(format!(
        "{LAYOUT_MARKER} v{LAYOUT_VERSION}"
    )))
    .chain(chunks.into_iter().map(|chunk| format!("# {chunk}")))
    .chain(std::iter::once(LAYOUT_END.to_string()))
    .collect::<Vec<_>>()
    .join("\n"))
}

pub fn rename_node(workspace: &mut Workspace, node_id: &str, new_name: &str) -> Result<(), String> {
    let new_name = new_name.trim();
    if new_name.is_empty() {
        return Err("El nombre del nodo no puede estar vacío.".into());
    }
    let node = workspace
        .nodes
        .iter_mut()
        .find(|node| node.id == node_id)
        .ok_or_else(|| "El nodo ya no existe.".to_string())?;
    let old_name = node.data.name.clone();
    let is_model = node.kind == "model";
    node.data.name = new_name.to_string();
    if is_model {
        for candidate in &mut workspace.nodes {
            for relationship in &mut candidate.data.relationships {
                relationship.target = rename_reference(&relationship.target, &old_name, new_name);
            }
        }
    }
    Ok(())
}

fn read_layout(contents: &str) -> Option<LayoutPayload> {
    let lines = contents.lines().collect::<Vec<_>>();
    let start = lines
        .iter()
        .position(|line| line.trim().starts_with(&format!("{LAYOUT_MARKER} ")))?;
    let mut encoded = String::new();
    for line in lines.iter().skip(start + 1) {
        let line = line.trim();
        if line == LAYOUT_END {
            break;
        }
        if !line.starts_with('#') {
            return None;
        }
        encoded.push_str(line.trim_start_matches('#').trim());
    }
    let bytes = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    let layout = serde_json::from_slice::<LayoutPayload>(&bytes).ok()?;
    (layout.v == 1 || layout.v == 2).then_some(layout)
}

fn layout_data(
    layout: Option<&LayoutPayload>,
    key: &str,
) -> (Option<Point>, Option<(String, String, String)>) {
    let Some(layout) = layout else {
        return (None, None);
    };
    let position = layout.positions.get(key).map(|point| Point {
        x: point[0],
        y: point[1],
    });
    let group = layout.groups.get(key).and_then(|entry| match entry {
        LayoutGroup::Legacy(name) if !name.trim().is_empty() => {
            Some((name.clone(), String::new(), String::new()))
        }
        LayoutGroup::Details {
            name,
            class_path,
            id,
        } if !name.trim().is_empty() => Some((name.clone(), class_path.clone(), id.clone())),
        _ => None,
    });
    (position, group)
}

fn take_columns(definition: &mut Mapping) -> Vec<Column> {
    let mut columns = Vec::new();
    let keys = definition
        .keys()
        .filter_map(Value::as_str)
        .filter(|key| {
            !MODEL_SPECIAL_KEYS
                .iter()
                .any(|special| special.eq_ignore_ascii_case(key))
        })
        .map(str::to_string)
        .collect::<Vec<_>>();
    for name in keys {
        if let Some(value) = definition.remove(string(&name)) {
            columns.push(Column {
                id: format!("col-{}", uuid::Uuid::new_v4()),
                name,
                definition: value,
            });
        }
    }
    columns
}

fn take_relationships(definition: &mut Mapping) -> Vec<Relationship> {
    let Some(raw) = definition.remove(string("relationships")) else {
        return Vec::new();
    };
    let Some(map) = raw.as_mapping() else {
        return Vec::new();
    };
    let mut relationships = Vec::new();
    for (kind, targets) in map {
        let Some(kind) = kind.as_str() else {
            continue;
        };
        let targets = match targets {
            Value::Sequence(items) => items.iter().filter_map(value_to_string).collect::<Vec<_>>(),
            Value::String(value) => value
                .split(',')
                .map(str::trim)
                .map(str::to_string)
                .collect(),
            Value::Null => Vec::new(),
            value => value_to_string(value).into_iter().collect(),
        };
        for target in targets
            .into_iter()
            .filter(|target| !target.trim().is_empty())
        {
            relationships.push(Relationship {
                id: format!("rel-{}", uuid::Uuid::new_v4()),
                kind: kind.to_string(),
                target,
            });
        }
    }
    relationships
}

fn write_relationships(definition: &mut Mapping, relationships: &[Relationship]) {
    definition.remove(string("relationships"));
    if relationships.is_empty() {
        return;
    }
    let mut grouped = Mapping::new();
    for kind in RELATIONSHIP_TYPES {
        let targets = relationships
            .iter()
            .filter(|relationship| relationship.kind == *kind)
            .map(|relationship| relationship.target.trim())
            .filter(|target| !target.is_empty())
            .collect::<Vec<_>>();
        if !targets.is_empty() {
            grouped.insert(string(kind), string(&targets.join(", ")));
        }
    }
    for relationship in relationships {
        if !RELATIONSHIP_TYPES.contains(&relationship.kind.as_str()) {
            grouped.insert(string(&relationship.kind), string(&relationship.target));
        }
    }
    if !grouped.is_empty() {
        definition.insert(string("relationships"), Value::Mapping(grouped));
    }
}

fn parse_seeders(value: Option<&Value>) -> HashSet<String> {
    match value {
        Some(Value::Sequence(values)) => values.iter().filter_map(value_to_string).collect(),
        Some(Value::String(value)) => value
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .collect(),
        _ => HashSet::new(),
    }
}

fn mapping_get<'a>(mapping: &'a Mapping, key: &str) -> Option<&'a Value> {
    mapping.get(&string(key))
}

fn value_to_string(value: &Value) -> Option<String> {
    match value {
        Value::String(value) => Some(value.clone()),
        Value::Number(value) => Some(value.to_string()),
        Value::Bool(value) => Some(value.to_string()),
        _ => None,
    }
}

fn string(value: &str) -> Value {
    Value::String(value.to_string())
}

fn split_namespaced_name(value: &str) -> (String, String) {
    let normalized = value.replace('\\', "/");
    if let Some((class_path, name)) = normalized.rsplit_once('/') {
        (class_path.to_string(), name.to_string())
    } else {
        (String::new(), value.to_string())
    }
}

fn default_model_position(index: usize) -> Point {
    Point {
        x: 60.0 + (index / 3) as f64 * 330.0,
        y: 40.0 + (index % 3) as f64 * 260.0,
    }
}

fn model_yaml_name(node: &Node) -> String {
    let name = node.data.name.trim();
    if node.kind != "model" {
        return name.to_string();
    }
    let class_path = node
        .data
        .group_class
        .as_deref()
        .map(str::trim)
        .filter(|class_path| !class_path.is_empty())
        .or_else(|| {
            node.data
                .group
                .as_deref()
                .map(str::trim)
                .filter(|group| !group.is_empty())
        });
    match class_path {
        Some(class_path) => format!("{}/{}", fallback_class_path(class_path), name),
        None => name.to_string(),
    }
}

fn layout_name(node: &Node) -> String {
    model_yaml_name(node)
}

fn fallback_class_path(value: &str) -> String {
    let path = value
        .trim()
        .replace('\\', "/")
        .split('/')
        .filter(|part| !part.trim().is_empty())
        .map(|part| {
            let segment = part.trim().replace(' ', "_");
            let mut chars = segment.chars();
            let first = chars.next();
            match first {
                Some(first) if first.is_ascii_alphabetic() || first == '_' => {
                    format!("{first}{}", chars.collect::<String>())
                }
                Some(first) => format!("_{first}{}", chars.collect::<String>()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join("/");
    path
}

fn normalize_group_name(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(48)
        .collect()
}

fn unique_node_name(nodes: &[Node], base: &str, kind: &str) -> String {
    if !nodes
        .iter()
        .any(|node| node.kind == kind && node.data.name == base)
    {
        return base.to_string();
    }
    (2..)
        .map(|index| format!("{base}{index}"))
        .find(|name| {
            !nodes
                .iter()
                .any(|node| node.kind == kind && node.data.name == *name)
        })
        .unwrap_or_else(|| base.to_string())
}

fn find_model_target<'a>(models: &[&'a Node], reference: &str) -> Option<&'a Node> {
    let model_name = reference.split(':').next()?.trim().replace('\\', "/");
    models
        .iter()
        .copied()
        .find(|node| model_yaml_name(node).eq_ignore_ascii_case(&model_name))
        .or_else(|| {
            let base_name = model_name.rsplit('/').next().unwrap_or(&model_name);
            models
                .iter()
                .copied()
                .find(|node| node.data.name.eq_ignore_ascii_case(base_name))
        })
}

fn controller_model_name(name: &str) -> String {
    let base = name
        .split(['/', '\\'])
        .filter(|part| !part.is_empty())
        .next_back()
        .unwrap_or(name)
        .trim_end_matches("Controller");
    if base.ends_with('s') && base.len() > 1 {
        base[..base.len() - 1].to_string()
    } else {
        base.to_string()
    }
}

fn rename_reference(reference: &str, old_name: &str, new_name: &str) -> String {
    reference
        .split(':')
        .map(|part| {
            let (prefix, name) = part
                .rsplit_once('/')
                .map(|(prefix, name)| (Some(prefix), name))
                .or_else(|| {
                    part.rsplit_once('\\')
                        .map(|(prefix, name)| (Some(prefix), name))
                })
                .unwrap_or((None, part));
            if name == old_name {
                match prefix {
                    Some(prefix) => format!("{prefix}/{new_name}"),
                    None => new_name.to_string(),
                }
            } else {
                part.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(":")
}

fn project_name_from_header(contents: &str) -> Option<String> {
    let header = contents
        .lines()
        .find(|line| line.starts_with('#') && line.to_lowercase().contains("draft"))?;
    let (_, name) = header.split_once(" - ")?;
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_exports_relationships_groups_and_positions() {
        let mut workspace = import_yaml(
            "# Laravel Blueprint draft - Shop\nmodels:\n  Billing/Invoice:\n    amount: decimal:8,2\n    relationships:\n      belongsTo: User\n  User:\n    timestamps: true\ncontrollers:\n  Api/Invoice:\n    resource: api\nseeders: Billing/Invoice\n",
        )
        .unwrap();
        let invoice = workspace
            .nodes
            .iter()
            .find(|node| node.data.name == "Invoice")
            .unwrap();
        assert_eq!(invoice.data.group.as_deref(), Some("Billing"));
        assert_eq!(invoice.data.columns[0].name, "amount");
        assert!(invoice.data.seeder);

        let selected = HashSet::from([invoice.id.clone()]);
        workspace.assign_group(&selected, "Finance").unwrap();
        workspace.nodes[0].position = Point { x: 240.0, y: 80.0 };
        let yaml = export_yaml(&workspace).unwrap();
        let reopened = import_yaml(&yaml).unwrap();
        let reopened_invoice = reopened
            .nodes
            .iter()
            .find(|node| node.data.name == "Invoice")
            .unwrap();
        assert_eq!(reopened_invoice.data.group.as_deref(), Some("Finance"));
        assert_eq!(reopened_invoice.position, Point { x: 240.0, y: 80.0 });
        assert_eq!(reopened_invoice.data.relationships[0].target, "User");
        assert!(yaml.contains("belongsTo: User"));
        assert!(yaml.contains("seeders: Finance/Invoice"));
    }

    #[test]
    fn relationship_edges_resolve_namespaces_and_controller_links() {
        let mut workspace = import_yaml(
            "models:\n  Inventory/Product: {}\n  Order: {}\ncontrollers:\n  Api/ProductController:\n    resource: api\n",
        )
        .unwrap();
        let product_id = workspace
            .nodes
            .iter()
            .find(|node| node.data.name == "Product")
            .unwrap()
            .id
            .clone();
        let order_id = workspace
            .nodes
            .iter()
            .find(|node| node.data.name == "Order")
            .unwrap()
            .id
            .clone();
        workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == order_id)
            .unwrap()
            .data
            .relationships
            .push(Relationship {
                id: "rel".into(),
                kind: "belongsTo".into(),
                target: "Inventory/Product".into(),
            });
        let edges = workspace.edges();
        assert!(
            edges
                .iter()
                .any(|edge| edge.source_id == order_id && edge.target_id == product_id)
        );
        assert!(
            edges
                .iter()
                .any(|edge| edge.label == "handles" && edge.target_id == product_id)
        );
    }

    #[test]
    fn group_lifecycle_keeps_ids_and_removes_empty_assignment() {
        let mut workspace = Workspace::empty();
        let first = workspace.add_model();
        let second = workspace.add_model();
        let ids = HashSet::from([first.clone(), second.clone()]);
        let group_id = workspace.assign_group(&ids, "Billing").unwrap();
        workspace.rename_group(&group_id, "Finance").unwrap();
        assert!(
            workspace
                .nodes
                .iter()
                .all(|node| node.data.group.as_deref() == Some("Finance"))
        );
        workspace.ungroup(&group_id);
        assert!(workspace.nodes.iter().all(|node| node.data.group.is_none()));
    }

    #[test]
    fn assigning_selection_to_existing_group_adds_members_without_changing_id() {
        let mut workspace = Workspace::empty();
        let first = workspace.add_model();
        let second = workspace.add_model();
        let first_id = workspace
            .assign_group(&HashSet::from([first.clone()]), "Billing")
            .unwrap();

        let second_id = workspace
            .assign_group(&HashSet::from([second.clone()]), "Billing")
            .unwrap();

        assert_eq!(second_id, first_id);
        let group = workspace
            .groups()
            .into_iter()
            .find(|group| group.id == first_id)
            .unwrap();
        assert_eq!(
            group.node_ids.into_iter().collect::<HashSet<_>>(),
            HashSet::from([first, second])
        );
    }

    #[test]
    fn connections_update_relationships_and_controller_model_links() {
        let mut workspace = Workspace::empty();
        let user_id = workspace.add_model();
        let post_id = workspace.add_model();
        let controller_id = workspace.add_controller();
        workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == user_id)
            .unwrap()
            .data
            .name = "User".into();
        workspace
            .nodes
            .iter_mut()
            .find(|node| node.id == post_id)
            .unwrap()
            .data
            .name = "Post".into();

        workspace.connect_nodes(&post_id, &user_id).unwrap();
        assert_eq!(
            workspace
                .nodes
                .iter()
                .find(|node| node.id == post_id)
                .unwrap()
                .data
                .relationships[0]
                .target,
            "User"
        );
        assert!(workspace.connect_nodes(&post_id, &user_id).is_err());

        workspace.connect_nodes(&controller_id, &user_id).unwrap();
        assert_eq!(
            workspace
                .nodes
                .iter()
                .find(|node| node.id == controller_id)
                .unwrap()
                .data
                .model_id
                .as_deref(),
            Some(user_id.as_str())
        );
        workspace.connect_nodes(&post_id, &controller_id).unwrap();
        assert_eq!(
            workspace
                .nodes
                .iter()
                .find(|node| node.id == controller_id)
                .unwrap()
                .data
                .model_id
                .as_deref(),
            Some(post_id.as_str())
        );
    }

    #[test]
    fn invalid_yaml_and_empty_relationship_targets_are_reported() {
        assert!(
            import_yaml("models: [")
                .unwrap_err()
                .contains("YAML inválido")
        );
        let mut workspace = Workspace::empty();
        let model = workspace.add_model();
        assert!(
            workspace
                .add_relationship(&model)
                .unwrap_err()
                .contains("otro modelo")
        );
    }
}
