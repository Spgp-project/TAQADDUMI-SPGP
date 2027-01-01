<?php
// ---------------------------------------------------------------------------
// Fills an EMPTY Moodle test site with the courses, students and marks that SPGP's live test needs,
// and prints the access token. Never run it on a real site.
//
//   node tests/server/moodle-site/plan.mjs > plan.json
//   php tests/server/moodle-site/seed.php /path/to/moodle plan.json
//
// It uses Moodle's own functions only. What it sets up is also what AlMaarefa's administrator would
// set up for SPGP, except that the courses and students are already there:
//   1. web services and the REST protocol switched on;
//   2. an external service with exactly the four functions that SPGP calls, for named users only;
//   3. an account for SPGP that may use REST and is a non-editing teacher in the courses to be read;
//   4. a token for that account and that service.
// ---------------------------------------------------------------------------
define('CLI_SCRIPT', true);
if ($argc < 3) {
    fwrite(STDERR, "usage: php seed.php <moodle folder> <plan.json>\n");
    exit(1);
}
require($argv[1] . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->libdir . '/gradelib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->dirroot . '/webservice/lib.php');

$plan = json_decode(file_get_contents($argv[2]));
if ($DB->record_exists('course', ['shortname' => $plan->courses[0]->shortname])) {
    fwrite(STDERR, "This site already holds " . $plan->courses[0]->shortname . ". Use an empty test site.\n");
    exit(1);
}
\core\session\manager::set_user(get_admin());
$generator = new testing_data_generator();
$log = fn($m) => fwrite(STDERR, "[moodle-seed] $m\n");

// ---- people ----
$users = [];
foreach ($plan->users as $u) {
    $users[$u->key] = $generator->create_user(['username' => $u->username, 'email' => $u->email, 'firstname' => $u->firstname, 'lastname' => $u->lastname, 'idnumber' => $u->idnumber]);
}
$log(count($users) . ' users');

// ---- courses, grade items and marks ----
foreach ($plan->courses as $c) {
    $course = $generator->create_course(['fullname' => $c->fullname, 'shortname' => $c->shortname, 'idnumber' => $c->idnumber]);
    foreach ($c->students as $key) {
        $generator->enrol_user($users[$key]->id, $course->id, 'student');
    }
    foreach ($c->items as $i) {
        if ($i->type === 'quiz' || $i->type === 'assign') {
            $settings = ['course' => $course->id, 'name' => $i->name];
            $module = $generator->create_module($i->type, $settings + ($i->type === 'quiz' ? ['grade' => $i->max] : ['grade' => $i->max]));
            $item = grade_item::fetch(['itemtype' => 'mod', 'itemmodule' => $i->type, 'iteminstance' => $module->id, 'courseid' => $course->id]);
        } else if ($i->type === 'scale') {
            $scale = $generator->create_scale(['name' => $i->name . ' ' . $c->shortname, 'scale' => 'Poor, Fair, Good', 'courseid' => $course->id]);
            $item = new grade_item($generator->create_grade_item(['courseid' => $course->id, 'itemname' => $i->name, 'gradetype' => GRADE_TYPE_SCALE, 'scaleid' => $scale->id]), false);
            $item = grade_item::fetch(['id' => $item->id]);
        } else {
            $created = $generator->create_grade_item(['courseid' => $course->id, 'itemname' => $i->name, 'grademax' => $i->max]);
            $item = grade_item::fetch(['id' => $created->id]);
        }
        foreach ($i->marks as $m) {
            $item->update_final_grade($users[$m->key]->id, $m->value, 'spgp-test');
            if (!empty($m->hidden)) {
                grade_grade::fetch(['itemid' => $item->id, 'userid' => $users[$m->key]->id])->set_hidden(1);
            }
        }
        if (!empty($i->hidden)) {
            $item->set_hidden(1);
        }
    }
    grade_regrade_final_grades($course->id);
    $log("{$c->shortname}: " . count($c->students) . ' students, ' . count($c->items) . ' grade items');
    $courseids[$c->shortname] = (int) $course->id;
}

// ---- the web service, limited to four read-only functions ----
set_config('enablewebservices', 1);
set_config('webserviceprotocols', 'rest');
$service = $generator->create_user(['username' => 'spgp.service', 'email' => 'spgp.service@example.com', 'firstname' => 'SPGP', 'lastname' => 'Service', 'idnumber' => '']);
$roleid = create_role('SPGP web service', 'spgpws', 'May call the REST web service');
set_role_contextlevels($roleid, [CONTEXT_SYSTEM]);
assign_capability('webservice/rest:use', CAP_ALLOW, $roleid, context_system::instance()->id);
role_assign($roleid, $service->id, context_system::instance()->id);
foreach ($courseids as $id) {
    $generator->enrol_user($service->id, $id, 'teacher'); // 'teacher' is Moodle's non-editing teacher
}
$manager = new webservice();
$serviceid = $manager->add_external_service((object) ['name' => 'SPGP (read only)', 'shortname' => 'spgp', 'enabled' => 1, 'restrictedusers' => 1, 'downloadfiles' => 0, 'uploadfiles' => 0]);
foreach ($plan->functions as $f) {
    $manager->add_external_function_to_service($f, $serviceid);
}
$manager->add_ws_authorised_user((object) ['externalserviceid' => $serviceid, 'userid' => $service->id]);
$token = \core_external\util::generate_token(EXTERNAL_TOKEN_PERMANENT, $manager->get_external_service_by_id($serviceid), $service->id, context_system::instance());

// A second token for an account that is in no course and may not see any marks: for the permission test.
$outsider = $generator->create_user(['username' => 'outsider', 'email' => 'outsider@example.com', 'firstname' => 'No', 'lastname' => 'Access', 'idnumber' => '']);
role_assign($roleid, $outsider->id, context_system::instance()->id);
$manager->add_ws_authorised_user((object) ['externalserviceid' => $serviceid, 'userid' => $outsider->id]);
$weak = \core_external\util::generate_token(EXTERNAL_TOKEN_PERMANENT, $manager->get_external_service_by_id($serviceid), $outsider->id, context_system::instance());

echo json_encode(['url' => $CFG->wwwroot, 'release' => $CFG->release, 'token' => $token, 'weakToken' => $weak, 'courses' => $courseids], JSON_PRETTY_PRINT) . "\n";
