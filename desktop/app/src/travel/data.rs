// The shapes of `/api/travel`, as `shared/finance/travel.ts`. Every field defaults, as the fixtures leave most out.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlanItem {
    pub id: String,
    pub day: String,
    pub start: String,
    pub end: String,
    pub kind: String,
    pub title: String,
    pub place: String,
    #[serde(rename = "ref")]
    pub reference: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CheckItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Trip {
    pub id: String,
    pub name: String,
    pub from: String,
    pub to: String,
    pub notes: String,
    pub plan: Vec<PlanItem>,
    pub checklist: Vec<CheckItem>,
    pub created_at: f64,
    pub calendar: bool,
    pub edited: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Receipt {
    pub id: String,
    pub trip_id: String,
    pub name: String,
    pub mime: String,
    pub merchant: String,
    pub amount: Option<f64>,
    pub currency: String,
    pub date: String,
    pub category: String,
    pub note: String,
    pub read: String,
    pub added_at: f64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct TravelData {
    pub trips: Vec<Trip>,
    pub receipts: Vec<Receipt>,
    pub home: String,
}
