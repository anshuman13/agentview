// The server's travel routes: the trips and receipts, saving a trip, a checklist tick, the home address, the
// calendar scan and deleting a trip.
use std::time::Duration;

use serde_json::{Value, json};

use super::Api;
use crate::travel::data::{TravelData, Trip};

const WAIT: Duration = Duration::from_secs(30);
// Claude reads the calendar for the scan, which takes longer than a plain route.
const SCAN_WAIT: Duration = Duration::from_secs(120);

impl Api {
    pub fn travel(&self) -> Result<TravelData, String> {
        let v = self.json_call("GET", "/api/travel", &[], &Value::Null, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    // POST /api/travel/trip: a new trip without `id`, else an edit of the fields sent.
    pub fn travel_save(&self, trip: &Value) -> Result<Trip, String> {
        let v = self.json_call("POST", "/api/travel/trip", &[], trip, WAIT)?;
        serde_json::from_value(v).map_err(|e| e.to_string())
    }

    pub fn travel_check(&self, trip: &str, id: &str, done: bool) -> Result<(), String> {
        let body = json!({ "trip": trip, "id": id, "done": done });
        self.json_call("POST", "/api/travel/check", &[], &body, WAIT)
            .map(|_| ())
    }

    pub fn travel_home(&self, home: &str) -> Result<(), String> {
        let body = json!({ "home": home });
        self.json_call("POST", "/api/travel/home", &[], &body, WAIT).map(|_| ())
    }

    // POST /api/travel/scan: the trips added and updated from the calendar.
    pub fn travel_scan(&self) -> Result<(u64, u64), String> {
        let v = self.json_call("POST", "/api/travel/scan", &[], &Value::Null, SCAN_WAIT)?;
        Ok((v["added"].as_u64().unwrap_or(0), v["updated"].as_u64().unwrap_or(0)))
    }

    pub fn travel_delete(&self, id: &str) -> Result<(), String> {
        let body = json!({ "id": id });
        self.json_call("POST", "/api/travel/trip/delete", &[], &body, WAIT)
            .map(|_| ())
    }
}
