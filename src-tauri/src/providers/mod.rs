pub mod gitlab;

use crate::models::{
    BoardInfo, BoardList, IssueItem, LabelInfo, MilestoneInfo, UserRef,
};
use anyhow::{bail, Result};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardColumnKind {
    Backlog,
    Label { name: String },
    Milestone { id: u64 },
    Assignee { id: u64 },
    Closed,
}

impl BoardColumnKind {
    pub fn from_board_list(list: &BoardList) -> Result<Self> {
        match list.list_type.as_str() {
            "backlog" => Ok(Self::Backlog),
            "closed" => Ok(Self::Closed),
            "label" => {
                let name = list
                    .label_name
                    .clone()
                    .unwrap_or_else(|| list.title.clone());
                if name.trim().is_empty() {
                    bail!("看板标签列缺少 labelName");
                }
                Ok(Self::Label { name })
            }
            "milestone" => {
                let id = list
                    .milestone_id
                    .ok_or_else(|| anyhow::anyhow!("看板 Milestone 列缺少 milestoneId"))?;
                Ok(Self::Milestone { id })
            }
            "assignee" => {
                let id = list
                    .assignee_id
                    .ok_or_else(|| anyhow::anyhow!("看板 Assignee 列缺少 assigneeId"))?;
                Ok(Self::Assignee { id })
            }
            other => bail!("不支持的看板列类型: {other}"),
        }
    }

    pub fn scoped_label_key(label: &str) -> Option<&str> {
        label.rsplit_once("::").map(|(scope, _)| scope)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IssueColumnMutation {
    pub labels: Option<Vec<String>>,
    pub milestone_id: Option<u64>,
    pub assignee_ids: Option<Vec<u64>>,
    pub state_event: Option<String>,
}

pub fn infer_issue_list_id(board: &BoardInfo, issue: &IssueItem) -> String {
    if issue.state == "closed" {
        if let Some(closed) = board.lists.iter().find(|l| l.list_type == "closed") {
            return closed.id.clone();
        }
    }

    for list in &board.lists {
        match list.list_type.as_str() {
            "label" => {
                let target = list.label_name.as_deref().unwrap_or(&list.title);
                if issue.labels.iter().any(|l| l.name == target) {
                    return list.id.clone();
                }
            }
            "milestone" => {
                if let (Some(list_mid), Some(issue_m)) = (list.milestone_id, &issue.milestone) {
                    if issue_m.id == list_mid {
                        return list.id.clone();
                    }
                }
            }
            "assignee" => {
                if let Some(list_uid) = list.assignee_id {
                    if issue.assignees.iter().any(|u| u.id == list_uid) {
                        return list.id.clone();
                    }
                }
            }
            _ => {}
        }
    }

    board
        .lists
        .iter()
        .find(|l| l.list_type == "backlog")
        .or_else(|| board.lists.first())
        .map(|l| l.id.clone())
        .unwrap_or_else(|| "backlog".to_string())
}

pub fn compute_column_move_mutation(
    board: &BoardInfo,
    issue: &IssueItem,
    from_list: &BoardList,
    to_list: &BoardList,
) -> Result<IssueColumnMutation> {
    let from_kind = BoardColumnKind::from_board_list(from_list)?;
    let to_kind = BoardColumnKind::from_board_list(to_list)?;
    let mut mutation = IssueColumnMutation::default();

    let board_label_names: Vec<String> = board
        .lists
        .iter()
        .filter(|l| l.list_type == "label")
        .map(|l| l.label_name.clone().unwrap_or_else(|| l.title.clone()))
        .collect();

    if matches!(to_kind, BoardColumnKind::Closed) {
        mutation.state_event = Some("close".to_string());
        if let BoardColumnKind::Label { name: old_label } = &from_kind {
            let next_labels: Vec<String> = issue
                .labels
                .iter()
                .map(|l| l.name.clone())
                .filter(|n| n != old_label)
                .collect();
            if next_labels.len() != issue.labels.len() {
                mutation.labels = Some(next_labels);
            }
        }
        return Ok(mutation);
    }

    if matches!(from_kind, BoardColumnKind::Closed) || issue.state == "closed" {
        mutation.state_event = Some("reopen".to_string());
    }

    match to_kind {
        BoardColumnKind::Backlog => {
            let next_labels: Vec<String> = issue
                .labels
                .iter()
                .map(|l| l.name.clone())
                .filter(|n| !board_label_names.iter().any(|bl| bl == n))
                .collect();
            if next_labels.len() != issue.labels.len() {
                mutation.labels = Some(next_labels);
            }
            if matches!(from_kind, BoardColumnKind::Milestone { .. }) {
                mutation.milestone_id = Some(0);
            }
            if let BoardColumnKind::Assignee { id: old_uid } = from_kind {
                let next_ids: Vec<u64> = issue
                    .assignees
                    .iter()
                    .map(|u| u.id)
                    .filter(|&uid| uid != old_uid)
                    .collect();
                mutation.assignee_ids = Some(next_ids);
            }
        }
        BoardColumnKind::Label { name: target_label } => {
            let target_scope = BoardColumnKind::scoped_label_key(&target_label);
            let mut next_labels: Vec<String> = issue
                .labels
                .iter()
                .map(|l| l.name.clone())
                .filter(|existing| {
                    if let BoardColumnKind::Label { name: old_label } = &from_kind {
                        if existing == old_label {
                            return false;
                        }
                    }
                    if let Some(scope) = target_scope {
                        if BoardColumnKind::scoped_label_key(existing) == Some(scope) {
                            return false;
                        }
                    }
                    true
                })
                .collect();
            if !next_labels.iter().any(|n| n == &target_label) {
                next_labels.push(target_label);
            }
            mutation.labels = Some(next_labels);
        }
        BoardColumnKind::Milestone { id } => {
            mutation.milestone_id = Some(id);
            if let BoardColumnKind::Label { name: old_label } = &from_kind {
                let next_labels: Vec<String> = issue
                    .labels
                    .iter()
                    .map(|l| l.name.clone())
                    .filter(|n| n != old_label)
                    .collect();
                if next_labels.len() != issue.labels.len() {
                    mutation.labels = Some(next_labels);
                }
            }
        }
        BoardColumnKind::Assignee { id } => {
            let mut next_ids: Vec<u64> = issue.assignees.iter().map(|u| u.id).collect();
            if let BoardColumnKind::Assignee { id: old_uid } = from_kind {
                next_ids.retain(|&uid| uid != old_uid);
            }
            if !next_ids.contains(&id) {
                next_ids.push(id);
            }
            mutation.assignee_ids = Some(next_ids);
            if let BoardColumnKind::Label { name: old_label } = &from_kind {
                let next_labels: Vec<String> = issue
                    .labels
                    .iter()
                    .map(|l| l.name.clone())
                    .filter(|n| n != old_label)
                    .collect();
                if next_labels.len() != issue.labels.len() {
                    mutation.labels = Some(next_labels);
                }
            }
        }
        BoardColumnKind::Closed => unreachable!(),
    }

    Ok(mutation)
}

pub fn apply_mutation_to_issue(
    issue: &mut IssueItem,
    mutation: &IssueColumnMutation,
    catalog_labels: &[LabelInfo],
    milestones: &[MilestoneInfo],
    members: &[UserRef],
) {
    if let Some(labels) = &mutation.labels {
        issue.labels = labels
            .iter()
            .map(|name| {
                catalog_labels
                    .iter()
                    .find(|l| l.name == *name)
                    .or_else(|| issue.labels.iter().find(|l| l.name == *name))
                    .cloned()
                    .unwrap_or_else(|| LabelInfo {
                        name: name.clone(),
                        color: "#64748b".to_string(),
                        text_color: Some("#ffffff".to_string()),
                    })
            })
            .collect();
    }

    if let Some(mid) = mutation.milestone_id {
        if mid == 0 {
            issue.milestone = None;
        } else {
            issue.milestone = milestones.iter().find(|m| m.id == mid).cloned();
        }
    }

    if let Some(aids) = &mutation.assignee_ids {
        issue.assignees = aids
            .iter()
            .filter_map(|aid| {
                members
                    .iter()
                    .find(|u| u.id == *aid)
                    .or_else(|| issue.assignees.iter().find(|u| u.id == *aid))
                    .cloned()
            })
            .collect();
    }

    if let Some(state_event) = &mutation.state_event {
        match state_event.as_str() {
            "close" => {
                issue.state = "closed".to_string();
                issue.closed_at = Some(chrono::Utc::now().to_rfc3339());
            }
            "reopen" => {
                issue.state = "opened".to_string();
                issue.closed_at = None;
            }
            _ => {}
        }
    }

    issue.updated_at = chrono::Utc::now().to_rfc3339();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::TimeStats;

    fn sample_board() -> BoardInfo {
        BoardInfo {
            id: 1,
            name: "Main Board".to_string(),
            hide_backlog_list: false,
            hide_closed_list: false,
            lists: vec![
                BoardList {
                    id: "backlog".to_string(),
                    list_type: "backlog".to_string(),
                    position: -1,
                    title: "Open / Backlog".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-10".to_string(),
                    list_type: "label".to_string(),
                    position: 0,
                    title: "排期中".to_string(),
                    color: Some("#6366f1".to_string()),
                    label_name: Some("排期中".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-11".to_string(),
                    list_type: "label".to_string(),
                    position: 1,
                    title: "进行中".to_string(),
                    color: Some("#3b82f6".to_string()),
                    label_name: Some("进行中".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-scoped-1".to_string(),
                    list_type: "label".to_string(),
                    position: 2,
                    title: "status::doing".to_string(),
                    color: Some("#0ea5e9".to_string()),
                    label_name: Some("status::doing".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-scoped-2".to_string(),
                    list_type: "label".to_string(),
                    position: 3,
                    title: "status::done".to_string(),
                    color: Some("#22c55e".to_string()),
                    label_name: Some("status::done".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-m1".to_string(),
                    list_type: "milestone".to_string(),
                    position: 4,
                    title: "v2.4".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: Some(24),
                    assignee_id: None,
                },
                BoardList {
                    id: "list-u1".to_string(),
                    list_type: "assignee".to_string(),
                    position: 5,
                    title: "Alice".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: Some(501),
                },
                BoardList {
                    id: "list-u2".to_string(),
                    list_type: "assignee".to_string(),
                    position: 6,
                    title: "Bob".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: Some(502),
                },
                BoardList {
                    id: "closed".to_string(),
                    list_type: "closed".to_string(),
                    position: 9999,
                    title: "Closed".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        }
    }

    fn sample_issue(labels: &[&str], state: &str) -> IssueItem {
        IssueItem {
            id: 100,
            iid: 42,
            project_id: "p1".to_string(),
            remote_project_id: 99,
            project_name: "demo".to_string(),
            title: "Test issue".to_string(),
            description: String::new(),
            state: state.to_string(),
            labels: labels
                .iter()
                .map(|l| LabelInfo {
                    name: (*l).to_string(),
                    color: "#333".to_string(),
                    text_color: None,
                })
                .collect(),
            assignees: vec![UserRef {
                id: 501,
                name: "Alice".to_string(),
                username: "alice".to_string(),
                avatar_url: None,
            }],
            author: None,
            milestone: None,
            time_stats: TimeStats::default(),
            user_notes_count: 0,
            merge_requests_count: 0,
            web_url: "http://gitlab/p/issues/42".to_string(),
            created_at: "2026-12-20T00:00:00Z".to_string(),
            updated_at: "2026-12-20T00:00:00Z".to_string(),
            closed_at: None,
            has_mention_for_me: false,
            todo_id: None,
            linked_thread: None,
        }
    }

    #[test]
    fn move_between_normal_label_columns_preserves_extra_labels() {
        let board = sample_board();
        let issue = sample_issue(&["排期中", "bug", "P0"], "opened");
        let from = &board.lists[1];
        let to = &board.lists[2];
        let m = compute_column_move_mutation(&board, &issue, from, to).unwrap();
        assert_eq!(
            m.labels,
            Some(vec!["bug".to_string(), "P0".to_string(), "进行中".to_string()])
        );
        assert_eq!(m.state_event, None);
    }

    #[test]
    fn move_into_scoped_label_replaces_same_scope_even_from_backlog() {
        let board = sample_board();
        let issue = sample_issue(&["status::doing", "frontend"], "opened");
        let from = &board.lists[0]; // backlog
        let to = &board.lists[4]; // status::done
        let m = compute_column_move_mutation(&board, &issue, from, to).unwrap();
        assert_eq!(
            m.labels,
            Some(vec!["frontend".to_string(), "status::done".to_string()])
        );
    }

    #[test]
    fn move_to_backlog_strips_board_labels_only() {
        let board = sample_board();
        let issue = sample_issue(&["进行中", "bug", "前端"], "opened");
        let from = &board.lists[2];
        let to = &board.lists[0];
        let m = compute_column_move_mutation(&board, &issue, from, to).unwrap();
        assert_eq!(
            m.labels,
            Some(vec!["bug".to_string(), "前端".to_string()])
        );
    }

    #[test]
    fn move_to_closed_and_reopen_from_closed() {
        let board = sample_board();
        let issue = sample_issue(&["进行中", "bug"], "opened");
        let close_m = compute_column_move_mutation(&board, &issue, &board.lists[2], &board.lists[8])
            .unwrap();
        assert_eq!(close_m.state_event.as_deref(), Some("close"));
        assert_eq!(close_m.labels, Some(vec!["bug".to_string()]));

        let closed_issue = sample_issue(&["bug"], "closed");
        let reopen_m = compute_column_move_mutation(
            &board,
            &closed_issue,
            &board.lists[8],
            &board.lists[2],
        )
        .unwrap();
        assert_eq!(reopen_m.state_event.as_deref(), Some("reopen"));
        assert_eq!(
            reopen_m.labels,
            Some(vec!["bug".to_string(), "进行中".to_string()])
        );
    }

    #[test]
    fn move_milestone_and_assignee_columns() {
        let board = sample_board();
        let issue = sample_issue(&["bug"], "opened");
        let ms_m =
            compute_column_move_mutation(&board, &issue, &board.lists[0], &board.lists[5]).unwrap();
        assert_eq!(ms_m.milestone_id, Some(24));

        let assign_m =
            compute_column_move_mutation(&board, &issue, &board.lists[6], &board.lists[7]).unwrap();
        assert_eq!(assign_m.assignee_ids, Some(vec![502]));
    }
}
